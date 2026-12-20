import {defineConfig} from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import {withDemoRadarCsp} from './lib/desktop-csp.mjs';
// Demo Radar (AGPL-3.0, https://github.com/sunspinx/cod-demo-radar): own Vue bundle shown in an iframe at demo-radar/.
const csp = {name:'demo-radar-csp', apply:'build', transformIndexHtml:{order:'post', handler:withDemoRadarCsp}};
export default defineConfig({
  root:'demo-radar', base:'./', plugins:[vue(), csp],
  css:{postcss:{plugins:[tailwindcss('./tailwind.demo-radar.config.cjs'), autoprefixer()]}},
  build:{outDir:'../dist/demo-radar', emptyOutDir:true},
});
