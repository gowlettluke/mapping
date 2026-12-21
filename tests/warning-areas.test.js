import assert from 'node:assert/strict';
import test from 'node:test';
import {labelWarningAreas} from '../js/raster.js';

const mask = rows => ({
  width: rows[0].length, height: rows.length,
  visible: Uint8Array.from(rows.join(''), Number)
});

test('area labels retain small footprints, connect diagonals and span a coastline gap', () => {
  const source = mask(['1110010','0000001','0100000']);
  const land = mask(['1010010','0000001','0100000']);
  const labels = labelWarningAreas(source, land);
  assert.deepEqual([...labels], [
    1,0,1,0,0,2,0,
    0,0,0,0,0,0,2,
    0,3,0,0,0,0,0
  ]);
});
