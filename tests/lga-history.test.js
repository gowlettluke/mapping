import test from 'node:test';
import assert from 'node:assert/strict';
import {compareCheck, lgaCheck} from '../js/lga-history.js';

test('compares LGA membership, including first, empty, and unchanged results', () => {
  const previous = {at: 1, names: ['Brisbane', 'Logan']};
  const next = {at: 2, names: ['logan', 'Ipswich']};
  assert.equal(compareCheck(null, previous).added, undefined);
  assert.deepEqual(compareCheck(previous, next).added, ['Ipswich']);
  assert.deepEqual(compareCheck(previous, next).removed, ['Brisbane']);
  assert.deepEqual(compareCheck(next, {...next, names: [...next.names].reverse()}).removed, []);
  assert.deepEqual(compareCheck(previous, {at: 2, names: []}).removed, ['Brisbane','Logan']);
  assert.equal(compareCheck(next, previous).removed, undefined);
});

test('captures only verified warning LGAs on the two weather tabs', () => {
  const feature = {properties: {lga: 'Brisbane'}};
  const snapshot = {generated: new Date(), affected: [feature, feature], active: true};
  for (const profile of ['thunderstorm','severeWeather']) {
    assert.deepEqual(lgaCheck({...snapshot, profile}).names, ['Brisbane']);
    assert.deepEqual(lgaCheck({...snapshot, profile, active: false}).names, []);
    assert.equal(lgaCheck({...snapshot, profile, affected: [feature,{}]}), null);
  }
  assert.equal(lgaCheck({...snapshot, profile:'flooding'}), null);
});
