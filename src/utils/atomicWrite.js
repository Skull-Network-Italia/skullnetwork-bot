const fs = require('fs');
const path = require('path');

function writeFileAtomic(file, content) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmpFile = `${file}.${process.pid}.tmp`;
    try {
        fs.writeFileSync(tmpFile, content);
        fs.renameSync(tmpFile, file);
    } catch (error) {
        try { fs.unlinkSync(tmpFile); } catch {}
        throw error;
    }
}

function writeJsonAtomic(file, data) {
    writeFileAtomic(file, JSON.stringify(data, null, 2));
}

module.exports = { writeFileAtomic, writeJsonAtomic };
