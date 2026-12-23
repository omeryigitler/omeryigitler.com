// Isolated adapter for the Studio server handlers. Concurrency and access
// rules are verified separately against the Firestore emulator.
function fixture() {
  let seq = 0;
  const rows = new Map(), versions = new Map();
  const actor = { id: 'fixture', role: 'admin', source: 'gateway' };
  const remove = Symbol('delete');
  const admin = { firestore: { FieldValue: { serverTimestamp: () => Date.now(), delete: () => remove } } };
  function seed(path, data) {
    if (JSON.stringify(data) === JSON.stringify(rows.get(path))) return;
    rows.set(path, structuredClone(data));
    versions.set(path, (versions.get(path) || 0) + 1);
  }
  function snap(path) {
    return { id: path.split('/').at(-1), exists: rows.has(path), data: () => structuredClone(rows.get(path)),
      updateTime: { seconds: 1, nanoseconds: versions.get(path) || 0 } };
  }
  function collection(prefix) {
    const list = () => [...rows.keys()].filter(k => k.startsWith(prefix + '/') && !k.slice(prefix.length + 1).includes('/'));
    const query = paths => ({ limit: n => ({ docs: paths.slice(0, n).map(snap), empty: !paths.length }) });
    return {
      doc(id = 'fixture' + (++seq)) {
        const path = prefix + '/' + id;
        return { id, path, collection: name => collection(path + '/' + name) };
      },
      where(key, op, value) {
        if (op !== '==') throw Error('Unsupported query');
        return query(list().filter(k => rows.get(k)[key] === value));
      },
      orderBy(key, direction) {
        if (direction !== 'desc') throw Error('Unsupported order');
        return query(list().sort((a,b) => rows.get(b)[key] - rows.get(a)[key]));
      }
    };
  }
  const db = { collection, async runTransaction(fn) {
    const writes = [];
    const result = await fn({
      get: ref => ref.path ? snap(ref.path) : ref,
      set: (ref, data, options) => writes.push([ref.path, options?.merge ? { ...rows.get(ref.path), ...data } : data]),
      update(ref, patch) {
        const doc = structuredClone(rows.get(ref.path));
        for (const [field, value] of Object.entries(patch)) {
          const keys = field.split('.'), last = keys.pop();
          let target = doc;
          for (const key of keys) target = target[key] ||= {};
          if (value === remove) delete target[last];
          else target[last] = value;
        }
        writes.push([ref.path, doc]);
      }
    });
    for (const [path, data] of writes) seed(path, data);
    return result;
  } };
  return { db, admin, actor, rows, seed };
}
module.exports = fixture;
