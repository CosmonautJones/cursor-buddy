// Screenshot pixels -> overlay DIPs (src/mapping.js): the maths main and the drawings preview share.
const test = require('node:test');
const assert = require('node:assert');
const { mapPoint, mapMark, withCrop } = require('../src/mapping');

// A 2560x1440 display shot as a 2048x1152 thumbnail (scale 1.25), the cursor at thumbnail (1024, 576).
const shot = { display: { id: 7, bounds: { x: 0, y: 0, width: 2560, height: 1440 } }, width: 2048, height: 1152, hasCursor: true, cursorX: 1024, cursorY: 576 };

test('mapPoint scales to the display and clamps 4 px inside it', () => {
  assert.deepStrictEqual(mapPoint({ x: 100, y: 200, label: 'a', screen: 1 }, [shot]), { displayId: 7, x: 125, y: 250, label: 'a' });
  assert.strictEqual(mapPoint({ x: 0, y: 2000, screen: 1 }, [shot]).y, 1436);
});

test('mapMark scales circles, boxes and every route waypoint; a sketch is anchored at the cursor', () => {
  assert.deepStrictEqual(mapMark({ kind: 'circle', x: 80, y: 40, r: 20, screen: 1 }, [shot]), { kind: 'circle', x: 100, y: 50, r: 25, screen: 1, displayId: 7 });
  const route = mapMark({ kind: 'arrow', x1: 0, y1: 0, x2: 400, y2: 80, pts: [[0, 0], [200, 40], [400, 80]], screen: 1 }, [shot]);
  assert.deepStrictEqual(route.pts, [[0, 0], [250, 50], [500, 100]]);
  assert.deepStrictEqual([route.x2, route.y2], [500, 100]);
  const sk = mapMark({ kind: 'sketch', nodes: ['A'] }, [shot]);
  assert.deepStrictEqual([sk.anchorX, sk.anchorY, sk.displayId], [1280, 720, 7]);
});

test('withCrop cuts a zoom mark\'s source +20 % from the shot image and maps the crop box', () => {
  let cut = null;
  const image = { crop: r => { cut = r; return { toJPEG: () => Buffer.from('jpg') }; } };
  const withImage = Object.defineProperty({ ...shot }, 'image', { value: image });
  const raw = { kind: 'box', x1: 100, y1: 100, x2: 300, y2: 150, forms: ['zoom'], screen: 1 };
  const out = withCrop(raw, mapMark(raw, [withImage]), [withImage]);
  assert.deepStrictEqual(cut, { x: 80, y: 95, width: 240, height: 60 });
  assert.deepStrictEqual(out.cropBox, { x: 100, y: 118.75, w: 300, h: 75 });
  assert.ok(out.crop.startsWith('data:image/jpeg;base64,'));
  const plain = mapMark({ kind: 'box', x1: 1, y1: 1, x2: 9, y2: 9, screen: 1 }, [withImage]);
  assert.strictEqual(withCrop({ kind: 'box', screen: 1 }, plain, [withImage]), plain); // no zoom: untouched
});
