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
            const headTransform = {
              position: { x: 0, y: 1.65, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 },
              matrix: new Matrix4().makeTranslation(head.x, head.y, head.z).toArray(),
            };
            const views = (stereo ? ["left", "right"] : ["left"]).map((eye) => {
              const x = stereo ? (eye === "left" ? -.032 : .032) : 0;
              return { eye, projectionMatrix: projection, transform: {
                ...headTransform, position: { ...headTransform.position, x },
                matrix: new Matrix4().makeTranslation(x, head.y, head.z).toArray(),
              } };
            });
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
