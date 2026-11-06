// Auto-update for the installed build: checks the public releases repo at launch and every 6 hours,
// downloads in the background and installs when Buddy quits (or on "Restart to update" in the tray).
const SIX_HOURS = 6 * 3600_000;

function startUpdater({ app, log, onReady }) {
  if (!app.isPackaged || process.env.PORTABLE_EXECUTABLE_FILE) return null; // dev runs and old portable exes don't self-update
  const { autoUpdater } = require('electron-updater');
  autoUpdater.logger = { info: m => log(`update: ${m}`), warn: m => log(`update: ${m}`), error: m => log(`update error: ${m}`), debug() {} };
  autoUpdater.on('update-downloaded', info => onReady(info.version));
  const check = () => autoUpdater.checkForUpdates().catch(err => log(`update check failed: ${err.message}`));
  check();
  setInterval(check, SIX_HOURS).unref?.();
  return { install: () => autoUpdater.quitAndInstall(true, true) }; // silent, then relaunch
}

module.exports = { startUpdater };
