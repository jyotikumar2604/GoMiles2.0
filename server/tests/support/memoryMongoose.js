// A small IN-MEMORY stand-in for the parts of Mongoose this project uses. It lets the REAL models, hooks and controllers run
// in tests without MongoDB. It enforces: defaults, required, enum, min, unique (E11000), timestamps, and the pre/post hooks
// (including the booking status-transition rule). It does NOT reproduce real Mongo behaviour such as indexes, transactions or
// Mongoose casting, so it complements, and never replaces, a test against a real database (see docs/TESTING.md).
const Module = require('module');
let counter = 0;
const newId = () => (++counter).toString(16).padStart(24, '0');
const clone = (v) => structuredClone(v);
const plain = (d) => structuredClone(Object.fromEntries(Object.entries(d)));
const get = (o, path) => String(path).split('.').reduce((x, k) => (x == null ? undefined : x[k]), o);
const eq = (a, b) => (a instanceof Date || b instanceof Date ? +a === +b : a && typeof a === 'object' ? JSON.stringify(a) === JSON.stringify(b) : String(a) === String(b));

class Schema {
  constructor(def, opts = {}) { this.def = def; this.opts = opts; this.hooks = { pre: {}, post: {} }; }
  index() {} set() {}
  pre(ev, fn) { (this.hooks.pre[ev] = this.hooks.pre[ev] || []).push(fn); return this; }
  post(ev, fn) { (this.hooks.post[ev] = this.hooks.post[ev] || []).push(fn); return this; }
}
Schema.Types = { ObjectId: 'oid', Mixed: 'mixed' };

const test = (v, cond) => {
  if (cond instanceof RegExp) return typeof v === 'string' && cond.test(v);
  if (cond && typeof cond === 'object' && !(cond instanceof Date) && Object.keys(cond).some((k) => k.startsWith('$'))) {
    return Object.entries(cond).every(([op, a]) => {
      if (op === '$in') return a.some((x) => eq(v, x));
      if (op === '$ne') return !eq(v, a);
      if (v == null) return false;
      if (op === '$lt') return v < a; if (op === '$lte') return v <= a; if (op === '$gt') return v > a; if (op === '$gte') return v >= a;
      throw new Error('memoryMongoose: unsupported operator ' + op);
    });
  }
  return eq(v, cond);
};
const matches = (row, f) => Object.entries(f || {}).every(([k, c]) => (k === '$or' ? c.some((x) => matches(row, x)) : k === '$and' ? c.every((x) => matches(row, x)) : test(get(row, k), c)));
const defaultsOf = (def) => { const out = {}; for (const [k, s] of Object.entries(def)) { if (s && typeof s === 'object' && !Array.isArray(s) && 'default' in s) out[k] = typeof s.default === 'function' ? s.default() : clone(s.default); else if (Array.isArray(s) || (s && Array.isArray(s.type))) out[k] = []; } return out; };
const setPath = (o, path, val) => { const ks = path.split('.'); let t = o; ks.slice(0, -1).forEach((k) => { t[k] = t[k] || {}; t = t[k]; }); t[ks[ks.length - 1]] = val; };
const applyUpdate = (row, u, inserting) => {
  const has = Object.keys(u).some((k) => k.startsWith('$'));
  const sets = has ? u.$set || {} : u;
  for (const [k, v] of Object.entries(sets)) setPath(row, k, clone(v));
  for (const [k, v] of Object.entries(u.$inc || {})) setPath(row, k, (get(row, k) || 0) + v);
  if (inserting) for (const [k, v] of Object.entries(u.$setOnInsert || {})) setPath(row, k, clone(v));
};

const registry = [];
class Query {
  constructor(getter, single, wrap) { this.getter = getter; this.single = single; this.wrap = wrap; this._sort = null; this._limit = null; this._lean = false; }
  sort(s) { this._sort = s; return this; } limit(n) { this._limit = n; return this; } select() { return this; } lean() { this._lean = true; return this; }
  async exec() {
    let rows = this.getter();
    if (this._sort) { const [[k, dir]] = Object.entries(this._sort); rows = [...rows].sort((a, b) => (get(a, k) > get(b, k) ? 1 : get(a, k) < get(b, k) ? -1 : 0) * dir); }
    if (this._limit != null) rows = rows.slice(0, this._limit);
    const out = rows.map((r) => (this._lean ? clone(r) : this.wrap(r)));
    return this.single ? out[0] || null : out;
  }
  then(res, rej) { return this.exec().then(res, rej); }
}

function model(name, schema) {
  const store = new Map(), defaults = defaultsOf(schema.def), H = schema.hooks;
  const field = (k) => schema.def[k];
  const uniques = Object.keys(schema.def).filter((k) => field(k) && field(k).unique);
  const runHooks = async (list, ctx) => { for (const fn of list || []) await (fn.length > 0 ? new Promise((ok, no) => fn.call(ctx, (e) => (e ? no(e) : ok()))) : fn.call(ctx, ctx)); }; // pre hooks: next(err) style
  const runPost = async (list, ctx) => { for (const fn of list || []) await fn.call(ctx, ctx); };                                                                                       // post hooks: receive the document

  class Doc {
    constructor(data = {}, fromStore = false) {
      for (const k of ['$locals', '_snap', '_errors', 'isNew']) Object.defineProperty(this, k, { value: null, writable: true, enumerable: false });
      this.$locals = {}; this._errors = []; this.isNew = !fromStore;
      Object.assign(this, clone(defaults), clone(data));
      if (!this._id) this._id = newId();
      if (fromStore) { this._snap = plain(this); (H.post.init || []).forEach((f) => f.call(this, this)); }
    }
    isModified(p) { return this.isNew || JSON.stringify(this[p]) !== JSON.stringify(this._snap && this._snap[p]); }
    invalidate(path, msg) { this._errors.push(`${path}: ${msg}`); }
    set(path, v) { setPath(this, path, v); }
    toObject() { return plain(this); } toJSON() { return plain(this); }
    async save() {
      this._errors = [];
      await runHooks(H.pre.validate, this);
      for (const [k, s] of Object.entries(schema.def)) {
        if (!s || typeof s !== 'object' || Array.isArray(s)) continue;
        const v = this[k];
        if (s.required && (v === undefined || v === null || v === '')) this._errors.push(`${k}: is required`);
        if (v !== undefined && v !== null && Array.isArray(s.enum) && !s.enum.includes(v)) this._errors.push(`${k}: '${v}' is not an allowed value`);
        if (typeof v === 'number' && typeof s.min === 'number' && v < s.min) this._errors.push(`${k}: below minimum ${s.min}`);
      }
      if (this._errors.length) { const e = new Error(`${name} validation failed: ${this._errors.join('; ')}`); e.name = 'ValidationError'; throw e; }
      for (const k of uniques) { const v = this[k]; if (v == null) continue; for (const [id, row] of store) if (id !== this._id && eq(row[k], v)) { const e = new Error(`E11000 duplicate key error index: ${k}_1 dup key`); e.code = 11000; throw e; } }
      await runHooks(H.pre.save, this);
      const now = new Date(); if (schema.opts.timestamps) { if (this.isNew) this.createdAt = now; this.updatedAt = now; }
      store.set(this._id, plain(this)); this.isNew = false; this._snap = plain(this);
      await runPost(H.post.save, this);
      return this;
    }
  }
  const wrap = (r) => new Doc(r, true);
  const Model = Doc;
  Model.create = async (d) => { if (Array.isArray(d)) return Promise.all(d.map((x) => Model.create(x))); const doc = new Doc(d); await doc.save(); return doc; };
  Model.find = (f) => new Query(() => [...store.values()].filter((r) => matches(r, f)), false, wrap);
  Model.findOne = (f) => new Query(() => [...store.values()].filter((r) => matches(r, f)).slice(0, 1), true, wrap);
  Model.findById = (id) => Model.findOne({ _id: id });
  Model.countDocuments = async (f) => [...store.values()].filter((r) => matches(r, f)).length;
  Model.updateMany = async (f, u) => { let n = 0; for (const [id, row] of store) if (matches(row, f)) { applyUpdate(row, u); store.set(id, row); n++; } return { modifiedCount: n }; };
  Model.findOneAndUpdate = (f, u, o = {}) => new Query(() => {
    let row = [...store.values()].find((r) => matches(r, f));
    if (!row && o.upsert) { row = { ...clone(defaults) }; for (const [k, v] of Object.entries(f)) if (!k.startsWith('$') && !(v && typeof v === 'object')) row[k] = v; row._id = newId(); if (schema.opts.timestamps) row.createdAt = new Date(); applyUpdate(row, u, true); }
    else if (row) applyUpdate(row, u);
    if (!row) return [];
    if (schema.opts.timestamps) row.updatedAt = new Date();
    store.set(row._id, row); return [row];
  }, true, wrap);
  Model.findByIdAndUpdate = (id, u, o) => Model.findOneAndUpdate({ _id: id }, u, o);
  Model.__store = store;
  registry.push(store);
  return Model;
}

const fake = { Schema, model, isValidObjectId: (x) => /^[a-f0-9]{24}$/i.test(String(x)), connect: async () => {}, connection: { readyState: 1, on() {}, close: async () => {} }, Types: { ObjectId: 'oid' } };
// Makes `require('mongoose')` return the stand-in. Call BEFORE requiring any model or controller.
function install() { const orig = Module._load; Module._load = function (req, ...a) { return req === 'mongoose' ? fake : orig.call(this, req, ...a); }; return { reset: () => registry.forEach((s) => s.clear()), fake }; }
module.exports = { install };
