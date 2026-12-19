const test = require('node:test');
const assert = require('node:assert/strict');
const utils = require('../note-editor-utils.js');

test('getHandleMode identifies corner, horizontal edge, and vertical edge handles', () => {
    assert.equal(utils.getHandleMode('tl'), 'corner');
    assert.equal(utils.getHandleMode('br'), 'corner');
    assert.equal(utils.getHandleMode('ml'), 'width');
    assert.equal(utils.getHandleMode('mr'), 'width');
    assert.equal(utils.getHandleMode('tm'), 'height');
    assert.equal(utils.getHandleMode('bm'), 'height');
});

test('computeBoxResize keeps aspect clean on corners and enforces min/max bounds', () => {
    const shrink = utils.computeBoxResize({
        handle: 'br',
        dx: -400,
        dy: -10,
        startW: 300,
        startH: 200,
        editorW: 600,
        minPct: 15,
        maxPct: 100
    });
    assert.equal(shrink.mode, 'corner');
    assert.equal(shrink.widthPct, 15);
    assert.equal(shrink.heightPx, null);

    const grow = utils.computeBoxResize({
        handle: 'tl',
        dx: -120,
        dy: -20,
        startW: 300,
        startH: 200,
        editorW: 600,
        minPct: 15,
        maxPct: 100
    });
    assert.equal(grow.widthPct, 70);
    assert.equal(grow.heightPx, null);

    const overflowGuard = utils.computeBoxResize({
        handle: 'mr',
        dx: 600,
        dy: 0,
        startW: 400,
        startH: 200,
        editorW: 600,
        minPct: 15,
        maxPct: 100
    });
    assert.equal(overflowGuard.widthPct, 100);
    assert.equal(overflowGuard.heightPx, undefined);
});

test('computeBoxResize adjusts height cleanly on vertical edge handles with bounds', () => {
    const taller = utils.computeBoxResize({
        handle: 'bm',
        dx: 0,
        dy: 65,
        startW: 300,
        startH: 180,
        editorW: 600,
        minH: 48,
        maxH: 700
    });
    assert.equal(taller.mode, 'height');
    assert.equal(taller.widthPct, undefined);
    assert.equal(taller.heightPx, 245);

    const collapsedGuard = utils.computeBoxResize({
        handle: 'tm',
        dx: 0,
        dy: 300,
        startW: 300,
        startH: 180,
        editorW: 600,
        minH: 48,
        maxH: 700
    });
    assert.equal(collapsedGuard.heightPx, 48);
});

test('computeRotationAngleDeg computes degree around center and snaps cardinal angles', () => {
    assert.equal(utils.computeRotationAngleDeg({ x: 100, y: 100 }, { x: 101, y: 20 }, 4), 0);
    assert.equal(utils.computeRotationAngleDeg({ x: 100, y: 100 }, { x: 200, y: 101 }, 4), 90);
    assert.equal(utils.computeRotationAngleDeg({ x: 100, y: 100 }, { x: 100, y: 200 }, 4), 180);
    assert.equal(utils.computeRotationAngleDeg({ x: 100, y: 100 }, { x: 0, y: 100 }, 4), -90);
    assert.equal(utils.computeRotationAngleDeg({ x: 100, y: 100 }, { x: 160, y: 50 }, 0), 50);
});

test('computeFreeDropPosition computes page-anchored leftPct/topPx and rejects out-of-bounds drops', () => {
    const inside = utils.computeFreeDropPosition({
        clientX: 420,
        clientY: 310,
        dx: 60,
        dy: 40,
        containerRect: { left: 100, right: 700, top: 80, bottom: 880, width: 600, height: 800 },
        clientLeft: 0,
        clientTop: 0,
        clientWidth: 600,
        scrollTop: 0,
        widthPct: 40,
        minWidthPct: 25,
        maxWidthPct: 100,
        minTop: 12
    });
    assert.deepEqual(inside, {
        widthPct: 40,
        leftPct: 43.33,
        topPx: 190
    });

    const clampedEdge = utils.computeFreeDropPosition({
        clientX: 690,
        clientY: 70,
        dx: 10,
        dy: 50,
        containerRect: { left: 100, right: 700, top: 80, bottom: 880, width: 600, height: 800 },
        clientLeft: 0,
        clientTop: 0,
        clientWidth: 600,
        scrollTop: 20,
        widthPct: 50,
        minWidthPct: 25,
        maxWidthPct: 100,
        minTop: 0
    });
    assert.deepEqual(clampedEdge, {
        widthPct: 50,
        leftPct: 50,
        topPx: 0
    });

    const outside = utils.computeFreeDropPosition({
        clientX: 10,
        clientY: 200,
        dx: 0,
        dy: 0,
        containerRect: { left: 100, right: 700, top: 80, bottom: 880, width: 600, height: 800 }
    });
    assert.equal(outside, null);
});

