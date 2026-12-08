// Builds the Android app: web bundle -> Capacitor sync -> Gradle.
//   node scripts/android.mjs debug     -> android/app/build/outputs/apk/debug/app-debug.apk
//   node scripts/android.mjs release   -> signed release APK (needs android/keystore.properties)
// Tool locations default to D:\DevTools (JDK 21 + Android SDK); override with JAVA_HOME / ANDROID_HOME.
import { execSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const mode = process.argv[2] === 'release' ? 'release' : 'debug';
const devtools = 'D:/DevTools';
const jdk = process.env.JAVA_HOME || join(devtools, readdirSync(devtools).find((d) => d.startsWith('jdk-')) ?? '');
const sdk = process.env.ANDROID_HOME || join(devtools, 'Android', 'Sdk');
if (!existsSync(jdk) || !existsSync(sdk)) throw new Error(`JDK or Android SDK not found (${jdk}, ${sdk})`);
const env = { ...process.env, JAVA_HOME: jdk, ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk };
const run = (cmd, cwd = process.cwd()) => execSync(cmd, { stdio: 'inherit', env, cwd });

run('npx vite build --config vite.mobile.config.ts');
run('npx cap sync android');
const androidDir = join(process.cwd(), 'android');
run(`"${join(androidDir, 'gradlew.bat')}" ${mode === 'release' ? 'assembleRelease' : 'assembleDebug'}`, androidDir);

if (mode === 'release') {
  const { copyFileSync, mkdirSync } = await import('node:fs');
  const { version } = JSON.parse((await import('node:fs')).readFileSync('package.json', 'utf8'));
  mkdirSync('dist', { recursive: true });
  const out = join('dist', `Echo-${version}.apk`);
  copyFileSync(join(androidDir, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk'), out);
  console.log(`
APK: ${out}`);
}
