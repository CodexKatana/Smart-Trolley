let requestToken = 0;
let stream = null;
let returnFocus = null;
let scanIndex = 0;

function stopStream() {
  stream?.getTracks().forEach(track => track.stop());
  stream = null;
  const video = document.getElementById('liveCamVideo');
  if (video) { video.pause?.(); video.srcObject = null; video.hidden = true; }
}

function finishCamera() {
  stopStream();
  document.getElementById('liveCamShade').hidden = true;
  document.getElementById('liveCamButton')?.setAttribute('aria-expanded', 'false');
  document.getElementById('liveCamStatus').textContent = 'Camera is ready for a scan.';
  returnFocus = null;
}

async function openCamera(app) {
  const drawer = document.getElementById('liveCamDrawer');
  const opener = document.getElementById('liveCamButton');
  if (!drawer || !drawer.hidden) return;
  const token = ++requestToken;
  returnFocus = opener;
  app.dialogs.open(drawer, opener, document.getElementById('closeLiveCamButton'), finishCamera);
  document.getElementById('liveCamShade').hidden = false;
  opener?.setAttribute('aria-expanded', 'true');
  document.getElementById('liveCamStatus').textContent = 'Requesting camera access…';
  app.addJournal('Live Cam opened');
  await requestCameraStream(app, token, drawer);
}

async function requestCameraStream(app, token, drawer) {
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access is unavailable in this browser context.');
    const acquired = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    if (token !== requestToken || drawer.hidden) { acquired.getTracks().forEach(track => track.stop()); return; }
    stream = acquired;
    const video = document.getElementById('liveCamVideo');
    if (video) { video.srcObject = acquired; video.hidden = false; }
    document.getElementById('liveCamSimulator').hidden = true;
    document.getElementById('liveCamMode').textContent = 'Live camera';
    document.getElementById('liveCamStatus').textContent = 'Camera connected. Use Scan Detected Part to verify the next catalog item.';
  } catch (error) {
    if (token !== requestToken || drawer.hidden) return;
    stopStream();
    document.getElementById('liveCamSimulator').hidden = false;
    document.getElementById('liveCamMode').textContent = 'Simulator mode';
    const denied = error.name === 'NotAllowedError' ? ' Camera permission was declined.' : '';
    document.getElementById('liveCamStatus').textContent = `Camera unavailable; the scan simulator is ready.${denied}`;
  }
}

function closeCamera(app, restoreFocus = true) {
  const drawer = document.getElementById('liveCamDrawer');
  if (!drawer || drawer.hidden) return;
  const focusTarget = returnFocus;
  requestToken += 1;
  stopStream();
  document.getElementById('liveCamShade').hidden = true;
  app.dialogs.close(drawer, false);
  if (restoreFocus && focusTarget?.isConnected) focusTarget.focus();
  finishCamera();
}

async function scanDetected(app) {
  if (app.mutationPending || app.shiftRunning || !app.catalog.length) return;
  const product = app.catalog[scanIndex % app.catalog.length];
  scanIndex += 1;
  try {
    const result = await app.evaluate('add', { item: { sku: product.sku, quantity: 1 } }, `Live Cam verified · ${product.sku}`);
    if (!result) return;
    app.unscannedDrop = false;
    document.getElementById('refusalBanner').hidden = true;
    document.getElementById('liveCamStatus').textContent = `Verified ${product.sku} · ${product.name}`;
    app.features.liveOps.sweep();
    app.features.beep.play();
    app.toast(`${product.sku} verified by scanner.`);
  } catch (error) { document.getElementById('liveCamStatus').textContent = error.message; app.showError(error.message); }
}

/** Bind camera drawer lifecycle and verified scan action. @param {object} app Shared app context. @returns {void} Nothing. */
export function bindCamera(app) {
  app.features.camera = { close: restore => closeCamera(app, restore), toggle: () => document.getElementById('liveCamDrawer').hidden ? openCamera(app) : closeCamera(app), isOpen: () => !document.getElementById('liveCamDrawer').hidden };
  document.getElementById('liveCamButton')?.addEventListener('click', () => void openCamera(app));
  document.getElementById('closeLiveCamButton')?.addEventListener('click', () => closeCamera(app));
  document.getElementById('liveCamShade')?.addEventListener('click', () => closeCamera(app));
  document.getElementById('scanDetectedPartButton')?.addEventListener('click', () => void scanDetected(app));
  window.addEventListener('pagehide', () => closeCamera(app, false));
  app.features.camera.stop = stopStream;
}
