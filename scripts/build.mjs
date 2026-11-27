import {mkdir, readFile, writeFile} from 'node:fs/promises';
import * as options from '../dist/project-options.js';

const clientRoot = new URL('../dist/', import.meta.url);
const entrypoint = new URL('server/index.js', clientRoot);
const assetPaths = [
  'index.html', 'styles.css', 'app.js', 'project-options.js', 'warehouse-scene.js',
  'vendor/three/three.module.js', 'vendor/three/three.core.js',
  'vendor/three/OrbitControls.js', 'vendor/three/LICENSE'
];
const entries = await Promise.all(assetPaths.map(async path => [
  `/${path}`, await readFile(new URL(path, clientRoot), 'utf8')
]));
const seed = JSON.parse(await readFile(new URL('../server/seed.json', import.meta.url), 'utf8'));
const source = await readFile(new URL('../server/project.js', import.meta.url), 'utf8');

// Sites can deploy the client and API together as a single Worker ES module.
const inputs = {siteAssets:Object.fromEntries(entries), siteSeed:seed, siteOptions:options};
const declarations = Object.entries(inputs).map(([name, value]) => (
  `const ${name} = ${JSON.stringify(value)};`
));
await mkdir(new URL('server/', clientRoot), {recursive:true});
await writeFile(entrypoint, `${declarations.join('\n')}\n${source}
export default createProjectHandler({assets:siteAssets, seed:siteSeed, options:siteOptions});
`);
