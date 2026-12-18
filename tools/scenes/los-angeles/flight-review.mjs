import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

// Drive the same FPV controls as the user. Two fixed 1/15 s render intervals per video frame.
export async function recordFlight(page, root) {
  const directory = join(root, 'output/playwright');
  mkdirSync(directory, { recursive: true });
  const target = join(directory, 'harbor-flight.mp4');
  await page.evaluate(() => {
    const eng = window.engine;
    eng.resize(1280, 832, 1);
    let t = 0;
    const canvas = document.querySelector('canvas');
    window.paint = () =>
      eng.render(
        t,
        { isDark: false },
        { animated: true, colorMode: 'emerald' },
        null,
      );
    if (!eng.setMode('drone')) throw Error('Flight unavailable');
    let yaw = 0,
      pitch = -0.19;
    const smooth = (sec, a, b) => {
      const u = Math.max(0, Math.min(1, (sec - a) / (b - a)));
      return u * u * (3 - 2 * u);
    };
    window.nextFrame = (i) => {
      const count = 2;
      for (let part = 0; part < count; part++) {
        const sec = (i * count + part) / 15;
        eng.droneInput('ShiftLeft', true);
        eng.droneInput('KeyW', sec >= 0.65 && sec < 144);
        eng.droneInput('KeyQ', sec > 3 && sec < 13.4);
        eng.droneInput(
          'KeyE',
          (sec >= 59.8 && sec < 74) || (sec >= 106 && sec < 146),
        );
        const ang =
          smooth(sec, 59, 66) * 1.762 +
          smooth(sec, 96, 113) * 1.41 +
          smooth(sec, 115, 131) * 0.978;
        const tilt =
          -0.19 +
          0.148 * smooth(sec, 4, 13) +
          0.17 * smooth(sec, 38, 53) -
          0.245 * smooth(sec, 57, 68) -
          0.515 * smooth(sec, 82, 103) +
          0.352 * smooth(sec, 117, 139);
        eng.orbitBy((ang - yaw) / 3.6, (pitch - tilt) / 2.25);
        pitch = tilt;
        yaw = ang;
        t += 1 / 15;
        window.paint();
      }
      return {
        pose: eng.flight(),
        image: canvas.toDataURL('image/jpeg', 0.94).split(',')[1],
      };
    };
    window.paint();
  });
  await page.waitForLoadState('networkidle');

  const ff = spawn(
    'ffmpeg',
    [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'image2pipe',
      '-framerate',
      '24',
      '-vcodec',
      'mjpeg',
      '-i',
      '-',
      '-an',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-pix_fmt',
      'yuv420p',
      '-crf',
      '21',
      '-movflags',
      '+faststart',
      target,
    ],
    { stdio: ['pipe', 'ignore', 'inherit'], windowsHide: true },
  );
  await once(ff, 'spawn');
  const closed = once(ff, 'close');
  let failed;
  ff.stdin.on('error', (error) => {
    failed = error;
  });
  const route = new Set();
  try {
    for (let i = 0; i < 1125; i++) {
      const { pose, image } = await page.evaluate(
        (i) => window.nextFrame(i),
        i,
      );
      if (failed) throw failed;
      if (!route.has(pose.district)) {
        route.add(pose.district);
        console.log(pose.district, Math.round(pose.x), Math.round(pose.z));
      }
      if (!ff.stdin.write(Buffer.from(image, 'base64')))
        await once(ff.stdin, 'drain');
    }
  } finally {
    ff.stdin.end();
  }
  const [code] = await closed;
  if (code !== 0 || failed) throw failed ?? Error('FFmpeg failed: ' + code);
  if (!route.has('集装箱港') || !route.has('跨湾大桥'))
    throw Error('Incomplete flight');
  console.log(target);
}
