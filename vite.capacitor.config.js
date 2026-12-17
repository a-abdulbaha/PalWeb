import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import path from 'path';
import fs from 'fs';

const projectRoot = __dirname;
const capacitorRoot = path.resolve(projectRoot, 'capacitor');
const capacitorOutDir = path.resolve(projectRoot, 'dist/capacitor');

function copyPublicAsset(from, to) {
    const source = path.resolve(projectRoot, 'public', from);
    const destination = path.resolve(capacitorOutDir, to);

    if (!fs.existsSync(source)) {
        return;
    }

    fs.cpSync(source, destination, {
        recursive: true,
        force: true,
        filter: (assetPath) => path.basename(assetPath) !== '.DS_Store',
    });
}

function capacitorPublicAssets() {
    return {
        name: 'palweb-capacitor-public-assets',
        closeBundle() {
            copyPublicAsset('favicon.ico', 'favicon.ico');
            copyPublicAsset('icons', 'icons');
            copyPublicAsset('img', 'img');
        },
    };
}

export default defineConfig({
    base: './',
    publicDir: false,
    root: capacitorRoot,
    envDir: projectRoot,
    server: {
        fs: {
            allow: [
                projectRoot,
            ],
        },
    },
    plugins: [
        vue({
            template: {
                transformAssetUrls: {
                    base: null,
                    includeAbsolute: false,
                },
            },
        }),
        capacitorPublicAssets(),
    ],
    resolve: {
        alias: {
            '@': path.resolve(projectRoot, 'resources/js'),
            '@styles': path.resolve(projectRoot, 'resources/scss'),
            'virtual:pwa-register': path.resolve(projectRoot, 'resources/js/runtime/noopPwaRegister.js'),
        },
    },
    build: {
        outDir: capacitorOutDir,
        emptyOutDir: true,
    },
});
