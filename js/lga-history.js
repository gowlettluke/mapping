import {lgaName} from './geometry.js';
import {aest} from './utils.js';

export function lgaCheck(snapshot) {
  if (!['thunderstorm', 'severeWeather'].includes(snapshot.profile)) return null;
  const names = snapshot.active ? snapshot.affected.map(lgaName) : [];
  // Statewide context includes every council in affected, but none is warned.
  // An active footprint with incomplete names cannot establish removals.
  if (snapshot.active && (!names.length || names.some(name => !name))) return null;
  return {at: snapshot.generated.getTime(), names: [...new Set(names)]};
}

export function compareCheck(previous, current) {
  if (!previous) return {message: 'First LGA check saved in this browser.'};
  if (current.at < previous.at) return {message: 'A newer LGA check is already saved in this browser.'};
  const byName = names => new Map(names.map(name => [name.toLowerCase(), name]));
  const before = byName(previous.names), after = byName(current.names);
  const difference = (left, right) => [...left].filter(([id]) => !right.has(id))
    .map(([, name]) => name).sort((a, b) => a.localeCompare(b, 'en-AU'));
  return {message: 'Compared with the LGA check at ' + aest(previous.at),
    added: difference(after, before), removed: difference(before, after)};
}

let database;
function openDatabase() {
  if (!database) database = new Promise((resolve, reject) => {
    const request = indexedDB.open('qldMapping.lgaHistory', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('checks');
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); database = null; };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  }).catch(error => { database = null; throw error; });
  return database;
}

// Reading and advancing a baseline in one transaction also serialises tabs.
export async function recordCheck(key, current) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('checks', 'readwrite'), store = tx.objectStore('checks');
    const read = store.get(key);
    let result;
    read.onsuccess = () => {
      const previous = read.result;
      result = compareCheck(previous, current);
      if (!previous || current.at >= previous.at) store.put(current, key);
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error);
  });
}
