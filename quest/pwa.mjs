const download = document.querySelector("[data-offline-download]");
const status = document.querySelector("[data-offline-status]");

function askWorker(worker, type) {
  return new Promise((resolve, reject) => {
    const { port1, port2 } = new MessageChannel();
    const timeout = setTimeout(() => {
      port1.close();
      reject(new Error("Offline download timed out. Please try again."));
    }, 60_000);

    port1.onmessage = ({ data }) => {
      clearTimeout(timeout);
      port1.close();
      if (data.error) reject(new Error(data.error));
      else resolve(data);
    };
    try {
      worker.postMessage({ type }, [port2]);
    } catch (error) {
      clearTimeout(timeout);
      port1.close();
      port2.close();
      reject(error);
    }
  });
}

async function initialize() {
  if (!("serviceWorker" in navigator)) return;
  try {
    await navigator.serviceWorker.register(new URL("./sw.mjs", import.meta.url), {
      type: "module", updateViaCache: "none",
    });
    if (!download || !status) return;
    const registration = await navigator.serviceWorker.ready;
    const worker = () => navigator.serviceWorker.controller || registration.active;
    const show = ({ ready }) => {
      download.textContent = ready ? "Refresh offline copy" : "Download for offline use";
      status.textContent = ready ? "Conference replays ready offline." : "";
      status.hidden = !ready;
      download.hidden = false;
    };
    download.addEventListener("click", async () => {
      download.disabled = true;
      status.hidden = false;
      status.textContent = "Downloading conference replays\u2026";
      try {
        show(await askWorker(worker(), "offline-download"));
      } catch (error) {
        status.textContent = error.message;
      } finally {
        download.disabled = false;
      }
    });
    show(await askWorker(worker(), "offline-status"));
  } catch {
    // The online viewer stays usable where service workers are disabled.
  }
}

async function openSavedPhoneRole() {
  if (new URL(location.href).searchParams.get("launch") !== "1" || location.hash
      || !matchMedia("(display-mode: standalone)").matches) return false;
  try {
    const { rememberedPresenterRole } = await import("./presenter-link.mjs");
    if (rememberedPresenterRole() !== "phone") return false;
    location.replace(new URL("./presenter.html", import.meta.url));
    return true;
  } catch {
    return false;
  }
}

const localPreview = ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname)
  && location.pathname.startsWith("/preview/");
if (!localPreview && !await openSavedPhoneRole()) await initialize();
