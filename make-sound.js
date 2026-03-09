const fs = require('fs');

function generateShootWav(filePath) {
    const sampleRate = 44100;
    const duration = 0.2; // 200ms
    const numSamples = Math.floor(sampleRate * duration);
    const audioData = new Uint8Array(numSamples);

    for (let i = 0; i < numSamples; i++) {
        const t = i / sampleRate;
        // Pitch drop effect: from 1200Hz down to 200Hz
        const freq = 1200 - (1000 * (t / duration));

        // Envelope: sudden attack, exponential decay
        const amplitude = Math.max(0, 1.0 - (t / duration) * 1.5);

        // Square-ish wave for "pew" effect
        let sample = Math.sin(2 * Math.PI * freq * t);
        sample = sample > 0 ? 0.8 : -0.8;

        // Final mix -> 8 bit PCM (0 to 255)
        sample = (sample * amplitude) * 127 + 128;

        audioData[i] = Math.max(0, Math.min(255, sample));
    }

    // WAV header construction
    const buffer = Buffer.alloc(44 + numSamples);

    buffer.write('RIFF', 0);
    buffer.writeUInt32LE(36 + numSamples, 4);
    buffer.write('WAVE', 8);

    buffer.write('fmt ', 12);
    buffer.writeUInt32LE(16, 16);
    buffer.writeUInt16LE(1, 20); // PCM
    buffer.writeUInt16LE(1, 22); // Mono
    buffer.writeUInt32LE(sampleRate, 24);
    buffer.writeUInt32LE(sampleRate, 28);
    buffer.writeUInt16LE(1, 32);
    buffer.writeUInt16LE(8, 34); // 8-bit

    buffer.write('data', 36);
    buffer.writeUInt32LE(numSamples, 40);

    Buffer.from(audioData).copy(buffer, 44);

    fs.writeFileSync(filePath, buffer);
    console.log("WAV successfully generated at " + filePath);
}

generateShootWav('c:/Users/bsuha/APP/nod-to-jump/assets/sounds/shoot.wav');
