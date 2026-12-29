// Synthetic camera scene with a known object, screen ratio and foreground colour.
// Keep the simulated webcam tests as separate checks on stream lifecycle.
export async function installWalletCamera(page) {
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async ({ audio, video }) => {
      if (audio !== false || video.facingMode.ideal !== "environment") throw new Error("Expected a rear camera");
      const scene = document.createElement("canvas");
      scene.width = 720;
      scene.height = 1440;
      const context = scene.getContext("2d");
      function draw() {
        context.fillStyle = "#dedcd4";
        context.fillRect(0, 0, scene.width, scene.height);
        context.fillStyle = "#171818";
        context.beginPath();
        context.roundRect(110, 540, 500, 360, 18);
        context.fill();
        context.strokeStyle = "#363633";
        context.lineWidth = 6;
        context.strokeRect(125, 555, 470, 330);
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
