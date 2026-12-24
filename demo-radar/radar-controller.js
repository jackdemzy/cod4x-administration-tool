// State and behaviour of the Demo Radar page, without a UI framework (ported from upstream useDemoRadar.js).
// The match model holds large typed arrays, so it is plain data; the canvas is redrawn from a
// requestAnimationFrame loop and listeners are only told when something they show has changed.
import { buildMatch } from './engine/extract.js';
import { decodeIWI } from './engine/iwi.js';
import { densityImage, heatImage, heatPoints } from './engine/heat.js';
import {
    currentRoundIdx, firstRoundStart, idxAt, panelAt, playerSummary, prepareMatch, rangeBounds, roundJumpTarget, scoreboard,
} from './engine/match.js';
import {
    LANES, drawMap, drawTimeline, fitView, fromScreen, hitPlayer, timelineFraction, timelineHeight, zoomView,
} from './engine/renderer.js';
import { weaponLabel } from './engine/format.js';

export const DEMO_FILE = /\.dm_\d+$/i;
export const IMAGE_FILE = /\.(png|jpe?g|webp|iwi)$/i;
export const SPEEDS = [0.5, 1, 2, 4, 8];
const MINIMAP_NAME = /^[a-z0-9_-]{1,64}$/;

const dpr = () => Math.max(1, window.devicePixelRatio || 1);

// Map area kept free by Fit (CSS px): the score HUD on top and, on wide maps, the tool column on the right.
const FIT_INSET = { top: 116, side: 52, bottom: 8 };
const FIT_SIDE_INSET_MIN_WIDTH = 640;

const canvasFromRgba = (rgba, width, height = width) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').putImageData(new ImageData(rgba, width, height), 0, 0);

    return canvas;
};

/**
 * Minimap texture names to ask the backend for, best first. CoD4 only (CoD1/CoD2 have no installed images), and only
 * when the demo carries the minimap corners: without them the image could not be placed under the players.
 */
export const minimapCandidates = (meta) => {
    if (meta.game === 'cod1' || meta.game === 'cod2' || !meta.minimap) return [];
    const map = (meta.map || '').toLowerCase();
    const names = [meta.minimap?.material?.toLowerCase(), map && 'compass_map_' + map, map && map + '_compass'];

    return [...new Set(names.filter((name) => name && MINIMAP_NAME.test(name)))];
};

/**
 * @param {{ fetchMinimap?: (name: string) => Promise<Uint8Array|null> }} options fetchMinimap returns the .iwi
 *   bytes of a minimap from the CoD4 installation, null when it has none.
 */
export const createRadarController = ({ fetchMinimap = async () => null } = {}) => {
    const state = {
        library: [], match: null, loading: { active: false, file: '', progress: 0, error: '' },
        playing: false, speed: 1, range: -1, selected: -1, time: 0, showGrenades: true, drawMode: false,
        hasStrokes: false, killFeed: true, fullscreen: false, mapMessage: null, tooltip: null, popover: null,
        panel: null, stats: [],
        heat: { type: 'off', team: 'all', side: 'all', player: -1, radius: 14, gain: 10, players: true },
        layers: { names: true, cones: true, trails: false, shots: true, killLines: true, deaths: true, bomb: true, mapImage: true },
    };

    // Not shown by the UI: written every frame or holding canvases
    const S = {
        t: 0, view: { s: 600, ox: 0, oy: 0 }, strokes: [], dirty: true, hover: null, drag: null,
        mapImage: null, background: null, heat: null, heatKey: '', panelKey: '', mapCanvas: null, timelineCanvas: null,
        laneLabels: {}, shownSecond: -1, imageToken: 0, root: null,
    };

    const listeners = new Set();
    let frameId = 0;
    let lastFrame = 0;
    let resizeObserver = null;

    const notify = () => listeners.forEach((listener) => listener());
    const set = (patch) => {
        Object.assign(state, patch);
        notify();
    };
    const invalidate = () => {
        S.dirty = true;
    };

    // ---------- loading
    const loadFiles = async (files) => {
        let last = null;

        for (const file of files) {
            set({ loading: { active: true, file: file.name, progress: 0, error: '' } });

            try {
                const data = new Uint8Array(await file.arrayBuffer());
                const parsed = await buildMatch(data, file.name, (progress) => {
                    set({ loading: { ...state.loading, progress } });
                });

                if (!parsed.n) throw new Error('no-snapshots');

                const prepared = prepareMatch(parsed, 'auto');
                set({ library: [...state.library, prepared] });
                last = prepared;
            } catch (error) {
                console.error(error);
                set({ loading: { ...state.loading, error: error.message === 'no-snapshots' ? 'noSnapshots' : 'parseFailed' } });
                await new Promise((resolve) => setTimeout(resolve, 2500));
            }
        }

        set({ loading: { ...state.loading, active: false } });

        if (last) openMatch(last);
    };

    const useImage = (image) => {
        S.mapImage = image;
        set({ mapMessage: null });
        invalidate();
    };

    const loadMapImage = async (m) => {
        S.mapImage = null;
        S.background = null;
        // a newer demo or an image the user picked meanwhile wins over this lookup
        const token = ++S.imageToken;
        const current = () => state.match === m && S.imageToken === token;
        const names = minimapCandidates(m.meta);

        for (const name of names) {
            try {
                const bytes = await fetchMinimap(name);

                if (!current()) return;
                if (!bytes) continue;
                const image = decodeIWI(bytes);
                useImage(canvasFromRgba(image.rgba, image.width, image.height));

                return;
            } catch (error) {
                console.error(error);
            }
        }

        if (!current()) return;

        if (m.meta.game !== 'cod1' && m.meta.game !== 'cod2' && !m.meta.minimap) {
            set({ mapMessage: { key: 'noCalibration' } });
        } else {
            set({ mapMessage: { key: 'noImage', name: m.meta.minimap ? m.meta.minimap.material : m.meta.map, game: m.meta.game } });
        }
    };

    const loadMapImageFile = async (file) => {
        S.imageToken++;

        try {
            const data = new Uint8Array(await file.arrayBuffer());

            if (/\.iwi$/i.test(file.name)) {
                const image = decodeIWI(data);
                useImage(canvasFromRgba(image.rgba, image.width, image.height));
            } else {
                useImage(await createImageBitmap(new Blob([data])));
            }
        } catch (error) {
            set({ mapMessage: { key: 'customImageFailed', error: error.message } });
        }
    };

    /** Files dropped on the page: an image becomes the map image while a demo is open, demos are loaded. */
    const dropFiles = (files) => {
        const list = [...files];

        if (state.match && list.length && IMAGE_FILE.test(list[0].name)) {
            loadMapImageFile(list[0]);

            return;
        }

        const demos = list.filter((file) => DEMO_FILE.test(file.name));

        if (demos.length) loadFiles(demos);
    };

    // ---------- open / close
    const openMatch = (m) => {
        S.t = firstRoundStart(m);
        S.strokes = [];
        S.heatKey = '';
        S.heat = null;
        S.panelKey = '';
        S.shownSecond = -1;
        set({
            match: m, range: -1, selected: -1, playing: false, hasStrokes: false, popover: null, tooltip: null,
            heat: { ...state.heat, player: -1 }, stats: scoreboard(m), time: S.t, panel: null, mapMessage: null,
        });
        loadMapImage(m);
        requestAnimationFrame(() => {
            resize();
            fit();
        });
        invalidate();
    };

    const closeMatch = () => {
        set({ playing: false, match: null, tooltip: null, popover: null });

        if (document.fullscreenElement) document.exitFullscreen();
    };

    const removeFromLibrary = (m) => set({ library: state.library.filter((item) => item !== m) });

    // ---------- view
    const resize = () => {
        for (const canvas of [S.mapCanvas, S.timelineCanvas]) {
            if (!canvas) continue;
            const rect = canvas.getBoundingClientRect();
            canvas.width = Math.max(1, Math.round(rect.width * dpr()));
            canvas.height = Math.max(1, Math.round(rect.height * dpr()));
        }

        invalidate();
    };

    const fit = () => {
        if (!state.match || !S.mapCanvas) return;
        const d = dpr();
        const side = S.mapCanvas.clientWidth >= FIT_SIDE_INSET_MIN_WIDTH ? FIT_INSET.side * d : 0;
        S.view = fitView(state.match, S.mapCanvas.width, S.mapCanvas.height, { top: FIT_INSET.top * d, right: side, bottom: FIT_INSET.bottom * d, left: side });
        invalidate();
    };

    const zoom = (factor, sx, sy) => {
        if (!S.mapCanvas) return;
        S.view = zoomView(S.view, factor, sx ?? S.mapCanvas.width / 2, sy ?? S.mapCanvas.height / 2);
        invalidate();
    };

    // ---------- playback
    const bounds = () => rangeBounds(state.match, state.range);

    const seek = (t) => {
        if (!state.match) return;
        const [a, b] = bounds();
        S.t = Math.min(Math.max(t, a), b);
        invalidate();
    };

    const togglePlay = () => {
        if (!state.match) return;
        const [a, b] = bounds();

        if (!state.playing && S.t >= b - 10) seek(a);
        set({ playing: !state.playing });
    };

    const setRange = (index) => {
        set({ range: index });

        if (index >= 0) seek(state.match.rounds[index].spawn - state.match.t0);
        S.heatKey = '';
        invalidate();
    };

    const jumpRound = (direction) => {
        const m = state.match;

        if (!m || !m.rounds.length) return;
        const index = roundJumpTarget(m, m.t0 + S.t, direction);

        if (state.range >= 0) setRange(index);
        else seek(m.rounds[index].spawn - m.t0);
    };

    const seekToKill = (absoluteTime) => seek(absoluteTime - state.match.t0 - 2500);
    const currentRound = () => (state.match ? currentRoundIdx(state.match, state.match.t0 + S.t) : -1);

    // ---------- selection, heat, layers
    const selectPlayer = (cn) => {
        S.panelKey = '';
        set({ selected: cn });
        invalidate();
    };

    const updateHeat = (changes) => {
        S.heatKey = '';
        set({ heat: { ...state.heat, ...changes } });
        invalidate();
    };
    const setHeat = (type) => updateHeat({ type });

    const toggleLayer = (name) => {
        set({ layers: { ...state.layers, [name]: !state.layers[name] } });
        invalidate();
    };

    const toggleGrenades = () => {
        set({ showGrenades: !state.showGrenades });
        invalidate();
    };

    const toggleDraw = () => set({ drawMode: !state.drawMode });

    const clearDrawings = () => {
        S.strokes = [];
        set({ hasStrokes: false });
        invalidate();
    };

    const toggleKillFeed = () => set({ killFeed: !state.killFeed });
    const setSpeed = (speed) => set({ speed });
    const openPopover = (cn, x, y) => set({ popover: { ...playerSummary(state.match, cn), x, y } });
    const closePopover = () => set({ popover: null });

    const heatForPlayer = (cn, type) => {
        updateHeat({ player: cn, type });
        selectPlayer(cn);
        closePopover();
    };

    // ---------- map input (coordinates in CSS pixels relative to the canvas)
    const devicePoint = (x, y) => [x * dpr(), y * dpr()];

    const mapPointerDown = (x, y, button) => {
        const [dx, dy] = devicePoint(x, y);

        if (state.drawMode && button === 0) {
            S.strokes.push([fromScreen(S.view, dx, dy)]);
            if (!state.hasStrokes) set({ hasStrokes: true });
            S.drag = { draw: true };

            return;
        }

        S.drag = { x: dx, y: dy, ox: S.view.ox, oy: S.view.oy, moved: false };
    };

    const mapPointerMove = (x, y, overCanvas) => {
        const [dx, dy] = devicePoint(x, y);
        const drag = S.drag;

        if (drag && drag.draw) {
            S.strokes[S.strokes.length - 1].push(fromScreen(S.view, dx, dy));
            invalidate();

            return;
        }

        if (drag) {
            if (Math.abs(dx - drag.x) + Math.abs(dy - drag.y) > 3) drag.moved = true;
            S.view = { ...S.view, ox: drag.ox + (dx - drag.x), oy: drag.oy + (dy - drag.y) };
            invalidate();

            return;
        }

        S.hover = overCanvas ? { x: dx, y: dy, cx: x, cy: y } : null;
        if (!overCanvas && state.tooltip) set({ tooltip: null });
        invalidate();
    };

    const mapPointerUp = (overCanvas) => {
        const drag = S.drag;

        if (drag && !drag.draw && !drag.moved && overCanvas && state.match) {
            const hit = hitPlayer(state.match, S.view, state.match.t0 + S.t, drag.x, drag.y, dpr());
            selectPlayer(hit ? hit.cn : -1);
        }

        S.drag = null;
    };

    const mapLeave = () => {
        S.hover = null;
        set({ tooltip: null });
        invalidate();
    };

    const mapWheel = (deltaY, x, y) => {
        const [dx, dy] = devicePoint(x, y);
        zoom(Math.exp(-deltaY * 0.0015), dx, dy);
    };

    const timelineSeek = (x, width) => {
        const [a, b] = bounds();
        seek(a + timelineFraction(x, width) * (b - a));
    };

    // ---------- keyboard
    const onKeydown = (event) => {
        // only while the radar (or nothing) has the focus, and never for the app's own shortcuts with modifiers
        const active = document.activeElement;
        if (!state.match || event.ctrlKey || event.metaKey || event.altKey) return;
        if (active && active !== document.body && !S.root?.contains(active)) return;
        if (/INPUT|SELECT|TEXTAREA/.test(active?.tagName || '') || active?.isContentEditable) return;
        if ((event.key === ' ' || event.key === 'Enter') && /^(BUTTON|A)$/.test(active?.tagName || '')) return;
        const actions = {
            ' ': () => togglePlay(),
            ArrowRight: () => seek(S.t + (event.shiftKey ? 30000 : 5000)),
            ArrowLeft: () => seek(S.t - (event.shiftKey ? 30000 : 5000)),
            ']': () => jumpRound(1),
            '[': () => jumpRound(-1),
            '+': () => zoom(1.25),
            '=': () => zoom(1.25),
            '-': () => zoom(0.8),
            f: () => fit(),
            g: () => toggleGrenades(),
            d: () => toggleDraw(),
            h: () => setHeat(state.heat.type === 'off' ? 'presence' : 'off'),
            Escape: () => {
                selectPlayer(-1);
                closePopover();
                if (state.drawMode) toggleDraw();
            },
        };
        const action = actions[event.key];

        if (action) {
            if (event.key === ' ' || event.key.startsWith('Arrow')) event.preventDefault();
            action();
        }
    };

    // ---------- frame loop
    const buildHeat = () => {
        const m = state.match;
        const h = state.heat;
        const key = [m.meta.file, h.type, h.team, h.side, h.player, h.radius, h.gain, state.range].join('|');

        if (key === S.heatKey) return;
        S.heatKey = key;
        const image = heatImage(m, heatPoints(m, h, state.range), h);
        S.heat = { canvas: canvasFromRgba(image.rgba, image.size), box: image.box };
    };

    const render = () => {
        const m = state.match;
        const T = m.t0 + S.t;
        const patch = {};

        if (S.mapCanvas) {
            const heatOn = state.heat.type !== 'off';

            if (heatOn) buildHeat();
            if (!S.mapImage && state.layers.mapImage && !S.background) {
                const image = densityImage(m);
                S.background = canvasFromRgba(image.rgba, image.size);
            }

            drawMap(S.mapCanvas.getContext('2d'), {
                m, T, view: S.view, dpr: dpr(), layers: state.layers, heatOn,
                showPlayers: !heatOn || state.heat.players,
                showGrenades: state.showGrenades,
                selected: state.selected,
                mapImage: S.mapImage,
                background: S.background,
                heat: heatOn ? S.heat : null,
                strokes: S.strokes,
            });

            if (S.hover && !S.drag) {
                const hit = hitPlayer(m, S.view, T, S.hover.x, S.hover.y, dpr());

                if (hit) {
                    const k = idxAt(m, T);
                    patch.tooltip = {
                        name: hit.s.p.name,
                        squad: hit.s.p.squad,
                        weapon: weaponLabel(m.weapons[hit.s.wpn - 1]),
                        hp: m.pov[k] === hit.s.p.cn ? m.hp[k] : null,
                        x: S.hover.cx + 14,
                        y: S.hover.cy + 10,
                    };
                } else if (state.tooltip) {
                    patch.tooltip = null;
                }
            }
        }

        const next = panelAt(m, T, state.selected);

        if (next.key !== S.panelKey) {
            S.panelKey = next.key;
            patch.panel = next;
        }

        if (S.timelineCanvas) {
            const wanted = timelineHeight(LANES.length);

            if (Math.abs(S.timelineCanvas.clientHeight - wanted) > 1) {
                S.timelineCanvas.style.height = wanted + 'px';
                resize();
            }

            drawTimeline(S.timelineCanvas.getContext('2d'), { m, t: S.t, range: state.range, lanes: LANES, labels: S.laneLabels, dpr: dpr() });
        }

        // the clock shows whole seconds, so the UI only re-renders when that changes
        const second = Math.floor(S.t / 1000);

        if (second !== S.shownSecond) {
            S.shownSecond = second;
            patch.time = S.t;
        }

        if (Object.keys(patch).length) set(patch);
    };

    const frame = (timestamp) => {
        const dt = Math.min(100, timestamp - lastFrame);
        lastFrame = timestamp;

        if (state.match) {
            if (state.playing) {
                const [, b] = bounds();
                S.t += dt * state.speed;

                if (S.t >= b) {
                    S.t = b;
                    set({ playing: false });
                }

                S.dirty = true;
            }

            if (S.dirty) {
                S.dirty = false;
                render();
            }
        }

        frameId = requestAnimationFrame(frame);
    };

    /** Registers the map ('mapCanvas') or timeline ('timelineCanvas') canvas; both follow their CSS size. */
    const attachCanvas = (kind, canvas) => {
        resizeObserver = resizeObserver || new ResizeObserver(() => resize());
        S[kind] = canvas;
        resizeObserver.observe(canvas);
        resize();

        if (kind === 'mapCanvas') fit();
    };

    const detachCanvas = (kind) => {
        if (S[kind]) resizeObserver?.unobserve(S[kind]);
        S[kind] = null;
    };

    const onFullscreenChange = () => {
        set({ fullscreen: Boolean(document.fullscreenElement) });
        requestAnimationFrame(() => {
            resize();
            fit();
        });
    };

    const toggleFullscreen = (element) => {
        if (document.fullscreenElement) document.exitFullscreen();
        else if (element?.requestFullscreen) element.requestFullscreen();
    };

    const start = (laneLabels) => {
        S.laneLabels = laneLabels;
        window.addEventListener('keydown', onKeydown);
        document.addEventListener('fullscreenchange', onFullscreenChange);
        lastFrame = performance.now();
        frameId = requestAnimationFrame(frame);
    };

    const stop = () => {
        cancelAnimationFrame(frameId);
        window.removeEventListener('keydown', onKeydown);
        document.removeEventListener('fullscreenchange', onFullscreenChange);
        resizeObserver?.disconnect();
        resizeObserver = null;
    };

    const setLaneLabels = (labels) => {
        S.laneLabels = labels;
        invalidate();
    };

    /** The page's root element: keyboard shortcuts only apply while the focus is inside it. */
    const setRoot = (element) => {
        S.root = element;
    };

    const subscribe = (listener) => {
        listeners.add(listener);

        return () => listeners.delete(listener);
    };

    return {
        state, subscribe, currentTime: () => S.t,
        loadFiles, dropFiles, loadMapImageFile, openMatch, closeMatch, removeFromLibrary,
        fit, zoom, seek, togglePlay, setRange, setSpeed, jumpRound, seekToKill, currentRound,
        selectPlayer, setHeat, updateHeat, toggleLayer, toggleGrenades, toggleDraw, clearDrawings,
        toggleKillFeed, openPopover, closePopover, heatForPlayer, toggleFullscreen,
        mapPointerDown, mapPointerMove, mapPointerUp, mapLeave, mapWheel, timelineSeek,
        attachCanvas, detachCanvas, start, stop, setLaneLabels, setRoot,
    };
};
