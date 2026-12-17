// CSS `@import "pkg/file.css"`: a file next to the stylesheet when there is one, otherwise an npm package
// (fontsource, tailwindcss/theme, @scope/pkg/…), never an unresolved relative file.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { makeProject, run, readJson, cleanup } from './helpers.mjs';

let root, scan;
before(() => {
  root = makeProject({
    'package.json': JSON.stringify({ dependencies: { tailwindcss: '4.0.0', '@fontsource/inter': '5.0.0' } }),
    'src/app.css': [
      `@import "tailwindcss/theme";`,
      `@import "tailwindcss/utilities.css";`,
      `@import "@fontsource/inter/400.css";`,
      `@import "./local.css";`,
      `@import "sibling.css";`,
      `@import url("https://fonts.example.test/x.css");`,
      `@import "missing-thing/x.css";`,
      `@import "generated.css";`,
    ].join('\n'),
    'src/local.css': `a { color: red; }`,
    'src/sibling.css': `b { color: blue; }`,
    'src/theme.css': `/* a local file named like the package's sub-path must not capture tailwindcss/theme */`,
    'src/styles.scss': `@use "variables";\n@use "sass:math";\n@use "bootstrap/scss/mixins";`,
    'src/_variables.scss': `$a: 1;`,
  });
  run('scan.mjs', root);
  scan = readJson(path.join(root, 'floorplan', '.cache', 'scan.json'));
});
after(() => cleanup(root));

const importsOf = (file) => scan.edges.filter((e) => e.from === file).map((e) => e.to).join(' ');

test('package imports in CSS become npm packages, scoped ones and sub-paths included', () => {
  const ext = scan.externals.filter((e) => e.eco === 'npm').map((e) => e.name);
  for (const n of ['tailwindcss', '@fontsource/inter', 'missing-thing']) assert.ok(ext.includes(n), `${n} in ${ext}`);
});

test('a file beside the stylesheet still wins, and a look-alike by name elsewhere does not capture a package', () => {
  const s = importsOf('src/app.css');
  assert.ok(s.includes('src/local.css') && s.includes('src/sibling.css'));
  assert.ok(!s.includes('src/theme.css'));
});

test('Sass partials stay files, and a bare Sass name that is no file is not made a package', () => {
  assert.ok(importsOf('src/styles.scss').includes('src/_variables.scss'));
  const ext = scan.externals.map((e) => e.name);
  assert.ok(!ext.includes('generated.css') && !ext.includes('variables') && !ext.includes('sass:math'));
});

test('nothing in the stylesheet is reported unresolved except a URL', () => {
  const un = JSON.stringify(scan.unresolved || []);
  assert.ok(!/tailwindcss|fontsource|missing-thing/.test(un), un);
});
