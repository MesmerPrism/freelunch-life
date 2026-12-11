// Injected before the app in browser tests.
export const xrEmulatorSource = `
          import { Matrix4, PerspectiveCamera, Quaternion, Vector3 } from "/lab/fixed/renderer/vendor/three.module.min.js";
          {
            const stereo = new URLSearchParams(location.search).has("stereo");
            Object.defineProperty(window, "XRWebGLBinding", { configurable: true, value: undefined });
            WebGL2RenderingContext.prototype.makeXRCompatible = async () => {};
            window.XRWebGLLayer = class {
              constructor(_session, gl) {
                this.framebuffer = null; this.framebufferWidth = gl.drawingBufferWidth;
                this.framebufferHeight = gl.drawingBufferHeight;
              }
              getViewport(view) {
                const width = stereo ? Math.floor(this.framebufferWidth / 2) : this.framebufferWidth;
                return { x: view.eye === "right" ? width : 0, y: 0, width, height: this.framebufferHeight };
              }
            };

            const head = new Vector3(0, 1.65, 0), hand = new Vector3(0, 1.4, 0);
            const aim = new Vector3(0, 0, -1), inputRotation = new Quaternion();
            const projection = new PerspectiveCamera(55, (stereo ? 425 : 850) / 600, 0.025, 20).projectionMatrix.toArray();
            const headTransform = {}, views = [];
            function look(degrees) {
              const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), degrees * Math.PI / 180);
              function transform(position) {
                return { position, orientation: turn,
                  matrix: new Matrix4().compose(position, turn, new Vector3(1, 1, 1)).toArray() };
              }
              Object.assign(headTransform, transform(head));
              views.splice(0, views.length, ...(stereo ? ["left", "right"] : ["left"]).map((eye) => {
                const x = stereo ? (eye === "left" ? -.032 : .032) : 0;
                const eyePosition = new Vector3(x, 0, 0).applyQuaternion(turn).add(head);
                return { eye, projectionMatrix: projection, transform: transform(eyePosition) };
              }));
            }
            look(0);
            const source = {
              handedness: "right", targetRayMode: "tracked-pointer", targetRaySpace: {},
              gamepad: { axes: [0, 0, 0, 0] },
            };
            const tracker = {
              getViewerPose: () => ({ transform: headTransform,
                views }),
              getPose: () => {
                inputRotation.setFromUnitVectors(new Vector3(0, 0, -1), aim.clone().sub(hand).normalize());
                return { transform: { matrix: new Matrix4().compose(hand, inputRotation, new Vector3(1, 1, 1)).toArray() } };
              },
            };
            const dispatch = (name, data) => {
              const event = Object.assign(new Event(name), data);
              simulated.dispatchEvent(event);
            };
            let requestCount = 0, endCount = 0;
            const simulated = Object.assign(new EventTarget(), {
              visibilityState: "visible", environmentBlendMode: "opaque", inputSources: [source],
              renderState: { depthNear: .025, depthFar: 20 },
              updateRenderState(state) { Object.assign(this.renderState, state); },
              requestReferenceSpace: async () => ({}),
              requestAnimationFrame: (callback) => requestAnimationFrame((time) => callback(time, tracker)),
              cancelAnimationFrame: (handle) => cancelAnimationFrame(handle),
              async end() { endCount++; dispatch("end", {}); },
            });
            tracker.session = simulated;
            Object.defineProperty(navigator, "xr", { configurable: true, value: {
              isSessionSupported: async () => true,
              requestSession: async () => { requestCount++; return simulated; },
            } });
            window.emulator = {
              requestCount: () => requestCount,
              endCount: () => endCount,
              look,
              connect: () => dispatch("inputsourceschange", { added: [source], removed: [] }),
              point: (x, y, z) => aim.set(x, y, z),
              trigger: () => dispatch("select", { inputSource: source, frame: tracker }),
              grab: () => dispatch("selectstart", { inputSource: source, frame: tracker }),
              release: () => {
                dispatch("select", { inputSource: source, frame: tracker });
                dispatch("selectend", { inputSource: source, frame: tracker });
              },

              stick: (axis, horizontal = 0) => { source.gamepad.axes[3] = axis; source.gamepad.axes[2] = horizontal; },
              end: () => simulated.end(),
            };
          }
`;
