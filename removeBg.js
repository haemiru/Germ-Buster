const Jimp = require('jimp');

async function processImage(imagePath) {
    try {
        console.log('Processing', imagePath);
        const image = await Jimp.read(imagePath);

        image.scan(0, 0, image.bitmap.width, image.bitmap.height, function (x, y, idx) {
            var red = this.bitmap.data[idx + 0];
            var green = this.bitmap.data[idx + 1];
            var blue = this.bitmap.data[idx + 2];

            // If it's pure white or very close to it, make it transparent
            if (red > 240 && green > 240 && blue > 240) {
                this.bitmap.data[idx + 3] = 0; // alpha to 0 (transparent)
            }
        });

        await image.writeAsync(imagePath);
        console.log('Done', imagePath);
    } catch (e) {
        console.error(e);
    }
}

const images = [
    'assets/images/character_fly_1773012571396.png',
    'assets/images/enemy_germ_1773012584667.png',
    'assets/images/projectile_star_1773012599007.png',
    'assets/images/obstacle_rock_1773013325914.png'
];

async function run() {
    for (const img of images) {
        await processImage(img);
    }
}
run();
