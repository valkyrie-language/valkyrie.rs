import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
export const nativePath = join(dirname(fileURLToPath(import.meta.url)), 'lib', 'valkyrie.darwin-arm64.node');
const binding = require(nativePath);
export default binding;
