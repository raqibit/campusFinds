// Synthetic camera scene with a known object, screen ratio and foreground colour.
// Keep the simulated webcam tests as separate checks on stream lifecycle.
export async function installWalletCamera(page) {
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async ({ audio, video }) => {
      if (audio !== false || video.facingMode.ideal !== "environment") throw new Error("Expected a rear camera");
      const scene = document.createElement("canvas");
      scene.width = 1280;
      scene.height = 960;
      const context = scene.getContext("2d");
      function draw() {
        context.fillStyle = "#dedcd4";
        context.fillRect(0, 0, 1280, 960);
        context.fillStyle = "#171818";
        context.beginPath();
        context.roundRect(220, 180, 840, 600, 28);
        context.fill();
        context.strokeStyle = "#363633";
        context.lineWidth = 6;
        context.strokeRect(240, 200, 800, 560);
      }
      draw();
      const stream = scene.captureStream(10);
      const timer = setInterval(() => {
        if (stream.active) draw();
        else clearInterval(timer);
      }, 100);
      return stream;
    };
  });
  await page.context().grantPermissions(["geolocation"], { origin: new URL(page.url()).origin });
  await page.context().setGeolocation({ latitude: 7.44635, longitude: 3.89664, accuracy: 15 });
}
