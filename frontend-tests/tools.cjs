// Finds typescript / playwright whether they are installed here (npm install in frontend-tests) or somewhere else (HARNESS_EXTRA_NODE_PATH).
const path = require('path');
const extra = process.env.HARNESS_EXTRA_NODE_PATH ? [process.env.HARNESS_EXTRA_NODE_PATH] : [];
exports.tool = (name) => require(require.resolve(name, { paths: [__dirname, ...extra] }));
exports.extra = extra;
exports.OUT = process.env.HARNESS_OUT || require('os').tmpdir();
exports.ROOT = path.resolve(__dirname, '..');
