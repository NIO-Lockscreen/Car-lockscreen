import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const block = html.split('// ---- where the widgets sit ----')[1].split('// Widgets that can be resized')[0];

function setup() {
    let full = true;
    const saved = Object.fromEntries([['youtube-btn', 68], ['settings-btn', 78], ['calendar-widget', 88]]
        .map(([id, top]) => [id, { t: top+'%', l: '90%' }]));
    const prefs = new Map([
        ['lockscreenItemPositions_v5', JSON.stringify(saved)],
        ['lockscreenFullscreenFrame', JSON.stringify({ w: 1400, h: 900 })]
    ]);
    const items = Object.fromEntries(Object.keys(saved).map(id => [id, {
        id, style: {}, offsetWidth: 88, offsetHeight: 88, offsetParent: {},
        classList: { contains: () => false },
        get offsetLeft() { return parseInt(this.style.left, 10) || 0; },
        get offsetTop() { return parseInt(this.style.top, 10) || 0; }
    }]));
    const document = {
        fullscreenEnabled: true, get fullscreenElement() { return full ? {} : null; },
        getElementById: id => items[id], addEventListener() {}
    };
    const lockScreen = { clientWidth: 1400, clientHeight: 900, style: { setProperty() {} } };
    const window = { matchMedia: () => ({matches:false}), screen: {width:1400, height:900}, addEventListener() {} };
    const localStorage = { getItem: k => prefs.get(k), setItem: (k,v) => prefs.set(k,v) };
    runInNewContext(block + '\nloadPos(); window.placeAll = placeAll;', {
        window, document, localStorage, lockScreen, DRAGGABLE_ELEMENT_IDS: Object.keys(items)
    });
    return { window, prefs, items, xy: () => Object.values(items).map(e => [e.offsetLeft, e.offsetTop]),
        setMode(value, w, h) {
            full = value; lockScreen.clientWidth = w; lockScreen.clientHeight = h; window.placeAll();
        }};
}

test('compact viewport projects the right column without overlap or clipping', () => {
    const s = setup();
    s.setMode(false, 1120, 500);
    const r = s.xy();
    for (const [i, [x,y]] of r.entries()) {
        assert.ok(x >= 750 && x+88 <= 1120 && y >= 0 && y+88 <= 500, JSON.stringify(r));
        for (const [xx,yy] of r.slice(0,i)) assert.ok(Math.abs(x-xx)>=88 || Math.abs(y-yy)>=88);
    }
});

test('windowed layout and unrelated saves do not overwrite fullscreen anchors', () => {
    const s = setup();
    const orig = s.xy(), before = s.prefs.get('lockscreenItemPositions_v5');
    assert.deepEqual(orig, [[1260,612],[1260,702],[1260,792]]);
    for (let i=0; i<2; i++) {
        s.setMode(false, 1120, 500);
        s.window.saveItemPositions();
        assert.deepEqual(JSON.parse(s.prefs.get('lockscreenItemPositions_v5')), JSON.parse(before));
        s.setMode(true, 1400, 900);
        assert.deepEqual(s.xy(),orig);
    }
});

test('a manual windowed drag changes only the moved axis of that item', () => {
    const s = setup();
    const original = s.xy();
    s.setMode(false, 1120, 500);
    s.items['youtube-btn'].style.left = '500px';
    s.window.saveItemPositions();
    s.setMode(true, 1400, 900);
    const next = s.xy();
    assert.equal(next[0][0], 636);
    assert.equal(next[0][1], original[0][1]);
    assert.deepEqual(next.slice(1),original.slice(1));
});
