// electron-builder afterPack hook.
//
// Runs on every `desktop:package`, including the common case where signing was
// skipped for want of a Developer ID. See build/sign-adhoc.sh for why an
// unsigned bundle silently loses every macOS notification.
const { execFileSync } = require('node:child_process');
const path = require('node:path');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;

  const appName = `${context.packager.appInfo.productFilename}.app`;
  const appPath = path.join(context.appOutDir, appName);
  const script = path.join(__dirname, 'sign-adhoc.sh');

  execFileSync(script, [appPath], { stdio: 'inherit' });
};
