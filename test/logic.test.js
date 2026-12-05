const assert = require('assert');
const { applyChange } = require('../app.js');

assert.strictEqual(applyChange(8000, '2500', -1), 5500);
assert.strictEqual(applyChange(5500, '9000', -1), 0);
assert.strictEqual(applyChange(8000, '1500', 1), 9500);
assert.strictEqual(applyChange(8000, '', 1), 8000);
assert.strictEqual(applyChange(8000, '-5', 1), 8000);
assert.strictEqual(applyChange(8000, 'abc', -1), 8000);
console.log('OK: todas las pruebas de lógica pasaron');
