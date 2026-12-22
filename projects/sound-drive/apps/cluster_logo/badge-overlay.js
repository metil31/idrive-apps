'use strict';

const { Canvas } = require('./kit/canvas');
const { blurMask } = require('./blur');
const { drawHat, WIDTH, HEIGHT, REST } = require('./hat');

const MARGIN = 7;               // room round the hat for its shadow

// Downsample the master texture by covered area, weighting RGB by opacity.
function downsample(master, width, height) {
    const canvas = new Canvas(width, height);
    const stepX = master.w / width, stepY = master.h / height;
    const area = stepX * stepY;
    for (let y = 0; y < height; y++) {
        const top = y * stepY, bottom = Math.min(master.h, (y + 1) * stepY);
        for (let x = 0; x < width; x++) {
            const left = x * stepX, right = Math.min(master.w, (x + 1) * stepX);
            let alpha = 0, red = 0, green = 0, blue = 0;
            for (let row = Math.floor(top); row < bottom; row++) {
                const dy = Math.min(row + 1, bottom) - Math.max(row, top);
                for (let col = Math.floor(left); col < right; col++) {
                    const dx = Math.min(col + 1, right) - Math.max(col, left);
                    const offset = (row * master.w + col) * 4;
                    const weight = dx * dy * master.d[offset + 3];
                    alpha += weight;
                    red += weight * master.d[offset];
                    green += weight * master.d[offset + 1];
                    blue += weight * master.d[offset + 2];
                }
            }
            if (!alpha) continue;
            const offset = (y * width + x) * 4;
            canvas.d[offset] = Math.round(red / alpha);
            canvas.d[offset + 1] = Math.round(green / alpha);
            canvas.d[offset + 2] = Math.round(blue / alpha);
            canvas.d[offset + 3] = Math.round(alpha / area);
        }
    }
    return canvas;
}

function blendMask(canvas, mask, sigma, color) {
    const blurred = blurMask(mask, sigma);
    for (let y = 0; y < canvas.h; y++) {
        for (let x = 0; x < canvas.w; x++) {
            const cover = blurred[y * canvas.w + x] / 255;
            if (cover > 0.001) canvas._blend(x, y, color, cover);
        }
    }
}

function overlayPadding(height) {
    return Math.ceil(height * 1.8);
}

/** The hat for a badge this high, with its brim on the badge's top edge at hatX: { image, x, y } from the badge's corner. */
function hatFor(art, height, sway = 0) {
    const unit = height / art.height;
    const w = Math.round(WIDTH * unit), h = Math.round(HEIGHT * unit);
    return { image: downsample(drawHat(4, sway), w, h),
        x: Math.round((art.hatX - REST[0]) * unit), y: Math.round((1 - REST[1]) * unit) };
}

/** The hat with its shadow on what lies under it: the picture of the area it moves in. */
function wearHat({ area, d }, hat) {
    const canvas = new Canvas(area.w, area.h), shadow = new Canvas(area.w, area.h);
    canvas.d.set(d);
    shadow.blit(hat.image, MARGIN + 1, MARGIN + 2);
    blendMask(canvas, shadow, 1.7, [0, 0, 5, 212]);
    canvas.blit(hat.image, MARGIN, MARGIN);
    return canvas;
}

/** hat (hatFor) and snow (snowCap), both optional, are drawn in the margin above: the badge keeps its place and size.
 * The picture's `bare` is what lies under the hat and its shadow, for wearHat to draw the hat on: { area, d }. */
function drawOverlay(master, width, height, hat, badge = downsample(master, width, height), snow = null) {
    const pad = overlayPadding(height);
    const canvas = new Canvas(width + 2 * pad, height + 2 * pad);

    // Keep the map readable at the perimeter and darken it just under the lettering.
    for (const [horizontal, above, below, opacity, sigma] of [
        [.56, .42, .69, 112, .37],
        [.27, .17, .30, 226, .15],
    ]) {
        const mask = new Canvas(canvas.w, canvas.h);
        const extraX = Math.round(horizontal * height);
        const extraTop = Math.round(above * height), extraBottom = Math.round(below * height);
        mask.roundRect(pad - extraX, pad - extraTop, width + extraX * 2,
            height + extraTop + extraBottom, Math.round(height * .43), [0, 0, 0, opacity]);
        blendMask(canvas, mask, sigma * height, [3, 5, 8, 255]);
    }

    const outline = new Canvas(canvas.w, canvas.h);
    for (let y = 0; y < height; y++) {
        const from = y * width * 4;
        const to = ((pad + y + 2) * outline.w + pad + 1) * 4;
        outline.d.set(badge.d.subarray(from, from + width * 4), to);
    }
    blendMask(canvas, outline, 1.7, [0, 0, 5, 212]);
    canvas.blit(badge, pad, pad);
    if (snow) canvas.blit(snow.image, pad, pad + snow.y);
    if (hat) {
        const area = { x: pad + hat.x - MARGIN, y: pad + hat.y - MARGIN, w: hat.image.w + 2 * MARGIN, h: hat.image.h + 2 * MARGIN }, d = new Uint8Array(area.w * area.h * 4);
        for (let row = 0; row < area.h; row++) {
            const from = ((area.y + row) * canvas.w + area.x) * 4;
            d.set(canvas.d.subarray(from, from + area.w * 4), row * area.w * 4);
        }
        canvas.bare = { area, d };
        const worn = wearHat(canvas.bare, hat);
        for (let row = 0; row < area.h; row++) canvas.d.set(worn.d.subarray(row * area.w * 4, (row + 1) * area.w * 4), ((area.y + row) * canvas.w + area.x) * 4);
    }
    return canvas;
}

module.exports = { drawOverlay, wearHat, hatFor, overlayPadding, downsample };
