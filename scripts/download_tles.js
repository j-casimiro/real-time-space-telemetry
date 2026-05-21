const fs = require('fs');
const path = require('path');
const https = require('https');

// Helper to fetch from url with User-Agent header to satisfy Celestrak rules
function fetchUrl(url) {
    return new Promise((resolve, reject) => {
        const parsedUrl = new URL(url);
        const options = {
            hostname: parsedUrl.hostname,
            path: parsedUrl.pathname + parsedUrl.search,
            method: 'GET',
            headers: {
                'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Accept': '*/*'
            }
        };

        https.get(options, (res) => {
            if (res.statusCode !== 200) {
                reject(new Error(`Failed to fetch: ${res.statusCode}`));
                return;
            }
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => resolve(data));
            res.on('error', reject);
        }).on('error', reject);
    });
}

function parseTLEText(text) {
    const lines = text.split('\n').map(line => line.trim()).filter(line => line.length > 0);
    const list = [];
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (line.startsWith('1 ') && i > 0 && i + 1 < lines.length) {
            const name = lines[i - 1];
            const line1 = line;
            const line2 = lines[i + 1];
            if (line2.startsWith('2 ')) {
                const id = line2.substring(2, 7).trim();
                list.push({ id, name, line1, line2 });
            }
        }
    }
    return list;
}

async function main() {
    const dataDir = path.join(__dirname, '..', 'data');
    if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
    }

    // 1. Download active satellites groups (using multiple smaller groups to bypass large "active" rate limits)
    const satGroups = ['stations', 'visual', 'weather', 'resource', 'science', 'amateur', 'iridium'];
    console.log("Downloading active satellites groups...");
    const combinedSats = [];
    const seenSatIds = new Set();

    for (const group of satGroups) {
        try {
            console.log(`Fetching satellite group: ${group}...`);
            const text = await fetchUrl(`https://celestrak.org/NORAD/elements/gp.php?GROUP=${group}&FORMAT=TLE`);
            const list = parseTLEText(text);
            console.log(`Parsed ${list.length} items from ${group}.`);

            list.forEach(item => {
                if (!seenSatIds.has(item.id)) {
                    seenSatIds.add(item.id);
                    combinedSats.push(item);
                }
            });
            // Sleep briefly to avoid hammering the API
            await new Promise(r => setTimeout(r, 500));
        } catch (e) {
            console.error(`Error downloading satellite group ${group}:`, e);
        }
    }

    console.log(`Successfully merged satellites. Total unique active satellites: ${combinedSats.length}`);
    try {
        fs.writeFileSync(
            path.join(dataDir, 'active.json'),
            JSON.stringify(combinedSats.map(s => ({ name: s.name, line1: s.line1, line2: s.line2 })), null, 2)
        );
        console.log("Saved active.json");
    } catch (e) {
        console.error("Error writing active.json:", e);
    }

    // 2. Download debris groups
    const debrisGroups = ['iridium-33-debris', 'cosmos-2251-debris', 'fengyun-1c-debris', 'cosmos-1408-debris'];
    console.log("Downloading space debris groups...");
    const combinedDebris = [];
    const seenDebrisIds = new Set();

    for (const group of debrisGroups) {
        try {
            console.log(`Fetching debris group: ${group}...`);
            const debrisText = await fetchUrl(`https://celestrak.org/NORAD/elements/gp.php?GROUP=${group}&FORMAT=TLE`);
            const debrisList = parseTLEText(debrisText);
            console.log(`Parsed ${debrisList.length} items from ${group}.`);

            debrisList.forEach(item => {
                if (!seenDebrisIds.has(item.id)) {
                    seenDebrisIds.add(item.id);
                    combinedDebris.push(item);
                }
            });
            // Sleep briefly
            await new Promise(r => setTimeout(r, 500));
        } catch (e) {
            console.error(`Error downloading debris group ${group}:`, e);
        }
    }

    console.log(`Successfully merged debris. Total unique debris: ${combinedDebris.length}`);
    try {
        fs.writeFileSync(
            path.join(dataDir, 'debris.json'),
            JSON.stringify(combinedDebris.map(d => ({ name: d.name, line1: d.line1, line2: d.line2 })), null, 2)
        );
        console.log("Saved debris.json");
    } catch (e) {
        console.error("Error writing debris.json:", e);
    }
}

main();
