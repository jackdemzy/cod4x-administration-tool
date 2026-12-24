// Demo Radar page of the desktop app (React port of the upstream Vue components of sunspinx/cod-demo-radar, AGPL-3.0).
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { createRadarController, SPEEDS } from './radar-controller.js';
import { translator } from './messages.js';
import { formatClock } from './engine/format.js';
import { teamColor } from './engine/renderer.js';
import { HEAT_TYPES } from './engine/heat.js';

const P = {
    bg: '#070b09', panel: '#0b120f', card: '#101915', border: '#26382f', accent: '#6bc47b', accentDim: '#12271a',
    text: '#e5eee8', muted: '#82938a', faint: '#5c6b63', danger: '#d45c5c', amber: '#e3b341', overlay: 'rgba(11,18,15,0.9)',
};
const LANE_KEYS = ['rounds', 'kills', 'grenades', 'smokes', 'bomb'];
const SKIP_MS = 5000;
const KILL_FEED_SIZE = 6;
const STAT_COLUMNS = ['k', 'd', 'diff', 'kd', 'hs', 'entry', 'nades'];

const iconButton = (active = false) => ({
    width: 32, height: 32, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 6, cursor: 'pointer',
    border: `1px solid ${active ? P.accent : P.border}`, background: active ? P.accentDim : P.overlay, color: active ? P.accent : P.text, fontSize: 14,
});
const plainButton = { background: 'transparent', border: `1px solid ${P.border}`, color: P.text, borderRadius: 6, padding: '4px 10px', cursor: 'pointer', fontSize: 12 };
const badge = { padding: '2px 6px', borderRadius: 4, background: 'rgba(255,255,255,0.06)', fontSize: 10, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 1, color: P.muted };
const sectionTitle = { fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1.5, color: P.muted, margin: '10px 0 4px' };
const row = { display: 'flex', alignItems: 'center', gap: 8, padding: '2px 0', cursor: 'pointer' };
const select = { background: P.card, border: `1px solid ${P.border}`, color: P.text, borderRadius: 6, padding: '4px 6px', fontSize: 12 };

/** Re-renders the component whenever the controller reports a change. */
function useController(controller) {
    const [, tick] = useReducer((n) => n + 1, 0);
    useEffect(() => controller.subscribe(tick), [controller]);
}

export function DemoRadarPage({ de, request }) {
    const t = translator(de ? 'de' : 'en');
    const controllerRef = useRef(null);
    if (!controllerRef.current) {
        controllerRef.current = createRadarController({
            fetchMinimap: async (name) => {
                const response = await request(`/api/demo-radar/minimap?name=${encodeURIComponent(name)}`);
                if (response.status === 404) return null;
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                return new Uint8Array(await response.arrayBuffer());
            },
        });
    }
    const radar = controllerRef.current;
    useController(radar);
    const laneLabels = Object.fromEntries(LANE_KEYS.map((lane) => [lane, t('lanes.' + lane)]));

    useEffect(() => {
        const preventDefault = (event) => event.preventDefault();
        const onDrop = (event) => {
            event.preventDefault();
            if (event.dataTransfer?.files?.length) radar.dropFiles(event.dataTransfer.files);
        };
        document.addEventListener('dragover', preventDefault);
        document.addEventListener('drop', onDrop);
        radar.start(laneLabels);
        return () => {
            document.removeEventListener('dragover', preventDefault);
            document.removeEventListener('drop', onDrop);
            radar.stop();
        };
    }, [radar]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => radar.setLaneLabels(laneLabels), [de]); // eslint-disable-line react-hooks/exhaustive-deps

    return (
        <div data-demo-radar="" style={{ color: P.text, fontSize: 13 }}>
            <p style={{ margin: '0 0 12px', color: P.muted, fontSize: 12, maxWidth: 820 }}>{t('intro')}</p>
            {radar.state.match ? <Viewer radar={radar} t={t} /> : <Library radar={radar} t={t} />}
            <a href="https://github.com/sunspinx/cod-demo-radar" target="_blank" rel="noopener noreferrer" style={{ display: 'inline-block', marginTop: 14, fontSize: 11, color: P.muted }}>{t('sourceCode')}</a>
        </div>
    );
}

function Library({ radar, t }) {
    const { library, loading } = radar.state;
    const input = useRef(null);
    const [dragging, setDragging] = useState(false);
    const percent = Math.round(loading.progress * 100);

    return (
        <div style={{ display: 'grid', gap: 16 }}>
            <label onDragEnter={() => setDragging(true)} onDragOver={() => setDragging(true)} onDragLeave={() => setDragging(false)} onDrop={() => setDragging(false)}
                style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, padding: '48px 24px', borderRadius: 10, cursor: 'pointer', textAlign: 'center',
                    border: `2px dashed ${dragging ? P.accent : P.border}`, background: dragging ? P.accentDim : 'rgba(255,255,255,0.02)' }}>
                <input ref={input} type="file" accept=".dm_1,.dm_2,.dm_3,.dm_4,.dm_5,.dm_6" multiple style={{ display: 'none' }}
                    onChange={() => { radar.loadFiles([...input.current.files]); input.current.value = ''; }} />
                <span aria-hidden="true" style={{ fontSize: 28, color: P.accent }}>◎</span>
                <span style={{ fontWeight: 600 }}>{t('drop.title')} <button type="button" onClick={() => input.current.click()} style={{ background: 'none', border: 'none', padding: 0, font: 'inherit', fontWeight: 600, color: P.accent, textDecoration: 'underline', cursor: 'pointer' }}>{t('drop.browse')}</button></span>
                <span style={{ fontSize: 12, color: P.muted }}>{t('drop.hint')}</span>
                <span style={{ fontSize: 11, color: P.faint }}>{t('drop.local')}</span>
                {(loading.active || loading.error) && (
                    <span style={{ width: '100%', maxWidth: 420, marginTop: 12 }} onClick={(event) => event.preventDefault()}>
                        <span role="progressbar" aria-valuenow={loading.error ? 100 : percent} aria-valuemin={0} aria-valuemax={100}
                            style={{ display: 'block', height: 6, borderRadius: 3, background: 'rgba(255,255,255,0.06)', overflow: 'hidden' }}>
                            <span style={{ display: 'block', height: '100%', width: `${loading.error ? 100 : percent}%`, background: loading.error ? P.danger : P.accent }} />
                        </span>
                        <span role="status" style={{ display: 'block', marginTop: 6, fontSize: 12, color: loading.error ? P.danger : P.muted }}>
                            {loading.error ? t('drop.' + loading.error, { file: loading.file }) : t('drop.parsing', { file: loading.file, percent })}
                        </span>
                    </span>
                )}
            </label>
            {library.length > 0 && (
                <div style={{ border: `1px solid ${P.border}`, borderRadius: 10, overflow: 'hidden' }}>
                    <div style={{ ...sectionTitle, margin: 0, padding: '10px 16px', borderBottom: `1px solid ${P.border}` }}>{t('library.title')}</div>
                    {library.map((item, index) => (
                        <div key={index} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 16px', borderTop: index ? `1px solid ${P.border}` : 'none' }}>
                            <button type="button" onClick={() => radar.openMatch(item)} style={{ flex: 1, minWidth: 0, textAlign: 'left', background: 'none', border: 'none', color: P.text, cursor: 'pointer', padding: 0 }}>
                                <span style={{ fontWeight: 600, marginRight: 8 }}>{item.meta.map || t('unknownMap')}</span>
                                <span style={badge}>{item.meta.gameLabel} · {item.meta.gametype || '?'}</span>
                                <span style={{ display: 'block', fontSize: 12, color: P.muted, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {item.meta.file} · {formatClock(item.t1 - item.t0)} · {t('library.rounds', { count: item.rounds.length })} · {t('library.kills', { count: item.kills.length })}
                                </span>
                            </button>
                            <span style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
                                <span style={{ color: teamColor(0) }}>{item.squads[0].name} {item.squads[0].wins}</span>
                                <span style={{ color: P.faint, margin: '0 4px' }}>:</span>
                                <span style={{ color: teamColor(1) }}>{item.squads[1].wins} {item.squads[1].name}</span>
                            </span>
                            <button type="button" aria-label={t('library.remove')} title={t('library.remove')} onClick={() => radar.removeFromLibrary(item)} style={{ ...plainButton, border: 'none', color: P.muted }}>✕</button>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

function Viewer({ radar, t }) {
    const { match, fullscreen } = radar.state;
    const root = useRef(null);
    const meta = match.meta;
    const modLabel = meta.modLabel || (meta.mod ? meta.mod.replace(/^mods\//, '') : t('stock'));
    const title = [meta.matchTitle || meta.hostname, meta.file, meta.startDate].filter(Boolean).join(' · ');
    // drag and drop leaves the focus on the menu, where the radar's shortcuts do not apply
    useEffect(() => { root.current?.focus({ preventScroll: true }); }, [match, fullscreen]);

    const viewer = (
        <div ref={root} tabIndex={-1} data-demo-radar="" style={{ display: 'flex', flexDirection: 'column', gap: 12, outline: 'none', ...(fullscreen ? { position: 'fixed', inset: 0, zIndex: 1000, background: P.bg, color: P.text, fontSize: 13, fontFamily: 'Inter,Segoe UI,system-ui,sans-serif', padding: 12, overflowY: 'auto' } : {}) }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                <button type="button" style={plainButton} onClick={radar.closeMatch}>‹ {t('back')}</button>
                <strong style={{ fontSize: 15 }}>{meta.map || t('unknownMap')}</strong>
                <span style={badge}>{meta.gameLabel || 'CoD4'} · {meta.gametype || '?'}</span>
                <span style={{ ...badge, color: P.amber }}>{t('local')} · {modLabel}</span>
                <span style={{ fontSize: 12, color: P.muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{title}</span>
            </div>
            <div style={{ border: `1px solid ${P.border}`, borderRadius: 10, overflow: 'hidden', flexShrink: 0 }}>
                <MapView radar={radar} t={t} height={fullscreen ? 'calc(100vh - 300px)' : 'max(520px, min(70vh, 880px))'} />
                <Controls radar={radar} t={t} onFullscreen={radar.toggleFullscreen} />
            </div>
            <Stats radar={radar} t={t} />
            <PlayerPopover radar={radar} t={t} />
        </div>
    );
    // the app's main column is a stacking context under the sidebar, so the window-filling view lives on <body>
    return fullscreen ? createPortal(viewer, document.body) : viewer;
}

function MapView({ radar, t, height }) {
    const { panel, tooltip, mapMessage, drawMode, hasStrokes, killFeed, selected } = radar.state;
    const canvas = useRef(null);
    const imageInput = useRef(null);
    const [dragging, setDragging] = useState(false);

    useLayoutEffect(() => {
        const element = canvas.current;
        const local = (event) => {
            const rect = element.getBoundingClientRect();
            return [event.clientX - rect.left, event.clientY - rect.top];
        };
        const onMove = (event) => radar.mapPointerMove(...local(event), event.target === element);
        const onUp = (event) => { setDragging(false); radar.mapPointerUp(event.target === element); };
        // wheel needs a non-passive listener so the page does not scroll while zooming
        const onWheel = (event) => { event.preventDefault(); radar.mapWheel(event.deltaY, ...local(event)); };
        radar.attachCanvas('mapCanvas', element);
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        element.addEventListener('wheel', onWheel, { passive: false });
        return () => {
            radar.detachCanvas('mapCanvas');
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            element.removeEventListener('wheel', onWheel);
        };
    }, [radar]);

    const onPointerDown = (event) => {
        const rect = canvas.current.getBoundingClientRect();
        setDragging(!drawMode);
        radar.mapPointerDown(event.clientX - rect.left, event.clientY - rect.top, event.button);
    };

    const round = panel?.round;
    const roundLabel = !round ? t('panel.warmup') : round.knife ? t('panel.knifeRound') : t('panel.round', { label: round.label });
    let roundResult = '';
    if (panel?.status === 'won') {
        const why = round.why;
        const reason = why ? (why.key ? t('reasons.' + why.key) : why.text) : '';
        roundResult = [t('panel.wonBy', { team: panel.winnerName }), reason].filter(Boolean).join(' - ');
    }
    const recentKills = killFeed ? (panel?.roundKills || []).slice(-KILL_FEED_SIZE) : [];
    let message = '';
    if (mapMessage?.key === 'noImage') {
        message = [t('map.noImage', { name: mapMessage.name || '?' }),
            mapMessage.game === 'cod2' ? t('map.cod2Hint') : mapMessage.game === 'cod1' ? t('map.cod1Hint') : t('map.cod4Hint'),
            t('map.dropHint')].join(' ');
    } else if (mapMessage) {
        message = t('map.' + mapMessage.key, { name: mapMessage.name || '?', error: mapMessage.error || '' });
    }

    return (
        <div style={{ position: 'relative', height, background: P.bg, userSelect: 'none' }}>
            <canvas ref={canvas} onPointerDown={onPointerDown} onPointerLeave={radar.mapLeave}
                style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', touchAction: 'none', cursor: drawMode ? 'crosshair' : dragging ? 'grabbing' : 'grab' }} />

            {panel && (
                <div style={{ position: 'absolute', left: '50%', top: 12, transform: 'translateX(-50%)', maxWidth: 'calc(100% - 6rem)', borderRadius: 8, background: P.overlay, border: `1px solid ${P.border}`, padding: '8px 16px', fontSize: 12, pointerEvents: 'none' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', alignItems: 'center', columnGap: 12 }}>
                        <span style={{ textAlign: 'right', fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: teamColor(0) }}>{panel.teams[0].name}</span>
                        <span style={{ fontWeight: 700, fontSize: 14, textAlign: 'center' }}>{panel.score[0]} <small style={{ color: P.faint, fontSize: 10 }}>{t('panel.versus')}</small> {panel.score[1]}</span>
                        <span style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: teamColor(1) }}>{panel.teams[1].name}</span>
                        <span style={{ gridColumn: 2, textAlign: 'center', fontFamily: 'monospace', fontSize: 14, color: panel.status === 'stratTime' ? P.amber : P.text }}>
                            {panel.status === 'stratTime' ? t('panel.stratTime') : formatClock(panel.roundTime)}
                        </span>
                        <small style={{ gridColumn: 2, textAlign: 'center', color: P.muted, fontSize: 10 }}>{roundLabel}</small>
                        {roundResult && <small style={{ gridColumn: '1 / 4', textAlign: 'center', color: P.text, fontSize: 10 }}>{roundResult}</small>}
                        {panel.teams.map((team) => (
                            <span key={team.squad} aria-label={t('panel.alive', { alive: team.alive, total: team.total })}
                                style={{ gridColumn: team.squad === 0 ? 1 : 3, display: 'flex', gap: 3, marginTop: 6, justifyContent: team.squad === 0 ? 'flex-end' : 'flex-start' }}>
                                {team.players.map((player) => (
                                    <button key={player.cn} type="button" title={player.name} aria-label={player.name} aria-pressed={player.selected}
                                        onClick={() => radar.selectPlayer(selected === player.cn ? -1 : player.cn)}
                                        style={{ pointerEvents: 'auto', width: 12, height: 12, padding: 0, borderRadius: '50%', cursor: 'pointer',
                                            background: player.alive ? teamColor(team.squad) : '#4b5563', opacity: player.alive ? 1 : 0.35,
                                            border: player.selected ? '2px solid #fff' : '1px solid rgba(0,0,0,0.4)' }} />
                                ))}
                            </span>
                        ))}
                    </div>
                </div>
            )}

            {recentKills.length > 0 && (
                <div aria-label={t('panel.killsThisRound')} style={{ position: 'absolute', right: 12, bottom: 12, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4, maxWidth: '60%', fontSize: 11 }}>
                    {recentKills.map((kill) => (
                        <button key={kill.t + kill.victim.name} type="button" onClick={() => radar.seekToKill(kill.t)}
                            style={{ display: 'flex', alignItems: 'center', gap: 6, maxWidth: '100%', borderRadius: 6, background: P.overlay, border: `1px solid ${P.border}`, padding: '3px 8px', cursor: 'pointer', color: P.text, fontSize: 11 }}>
                            <span style={{ fontFamily: 'monospace', fontSize: 10, color: P.faint }}>{formatClock(kill.time)}</span>
                            {kill.attacker && <b style={{ color: teamColor(kill.attacker.squad) }}>{kill.attacker.name}</b>}
                            <span style={{ color: P.muted }}>{kill.weapon}{kill.headshot && <b style={{ marginLeft: 4, color: P.danger, fontSize: 9 }}>{t('panel.hs')}</b>}</span>
                            <b style={{ color: teamColor(kill.victim.squad) }}>{kill.victim.name}</b>
                        </button>
                    ))}
                </div>
            )}

            <div style={{ position: 'absolute', right: 12, top: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <button type="button" style={iconButton(drawMode)} title={t('tools.draw')} aria-label={t('tools.draw')} aria-pressed={drawMode} onClick={radar.toggleDraw}>✎</button>
                {(drawMode || hasStrokes) && <button type="button" style={iconButton()} title={t('tools.clear')} aria-label={t('tools.clear')} onClick={radar.clearDrawings}>⌫</button>}
                <button type="button" style={iconButton()} title={t('tools.zoomIn')} aria-label={t('tools.zoomIn')} onClick={() => radar.zoom(1.3)}>+</button>
                <button type="button" style={iconButton()} title={t('tools.zoomOut')} aria-label={t('tools.zoomOut')} onClick={() => radar.zoom(1 / 1.3)}>−</button>
                <button type="button" style={iconButton()} title={t('tools.fit')} aria-label={t('tools.fit')} onClick={radar.fit}>⤢</button>
                <button type="button" style={iconButton()} title={t('tools.image')} aria-label={t('tools.image')} onClick={() => imageInput.current.click()}>▦</button>
                <input ref={imageInput} type="file" accept=".iwi,.png,.jpg,.jpeg,.webp" style={{ display: 'none' }}
                    onChange={(event) => { if (event.target.files[0]) radar.loadMapImageFile(event.target.files[0]); event.target.value = ''; }} />
                <Dropdown icon="≡" title={t('tools.layers')}><LayersMenu radar={radar} t={t} /></Dropdown>
                <Dropdown icon="◉" title={t('tools.heat')} active={radar.state.heat.type !== 'off'}><HeatMenu radar={radar} t={t} /></Dropdown>
            </div>

            {message && <div role="status" style={{ position: 'absolute', left: 12, bottom: 12, maxWidth: '38%', borderRadius: 8, background: P.overlay, border: `1px solid ${P.border}`, padding: '6px 10px', fontSize: 11, color: P.muted, pointerEvents: 'none' }}>{message}</div>}

            {tooltip && (
                <div style={{ position: 'absolute', left: tooltip.x, top: tooltip.y, zIndex: 10, borderRadius: 6, background: P.overlay, border: `1px solid ${P.border}`, padding: '3px 8px', fontSize: 11, whiteSpace: 'nowrap', pointerEvents: 'none' }}>
                    <b style={{ color: teamColor(tooltip.squad) }}>{tooltip.name}</b>
                    {tooltip.weapon && ` · ${tooltip.weapon}`}
                    {tooltip.hp !== null && ` · ${tooltip.hp} ${t('panel.hp')}`}
                </div>
            )}
        </div>
    );
}

/** Small menu that opens to the left of a map tool button and closes on an outside click or Escape. */
function Dropdown({ icon, title, active = false, children }) {
    const [open, setOpen] = useState(false);
    const root = useRef(null);
    useEffect(() => {
        if (!open) return undefined;
        const onClick = (event) => { if (!root.current?.contains(event.target)) setOpen(false); };
        const onKey = (event) => { if (event.key === 'Escape') setOpen(false); };
        document.addEventListener('click', onClick);
        document.addEventListener('keydown', onKey);
        return () => { document.removeEventListener('click', onClick); document.removeEventListener('keydown', onKey); };
    }, [open]);
    return (
        <div ref={root} style={{ position: 'relative' }}>
            <button type="button" style={iconButton(active || open)} title={title} aria-label={title} aria-expanded={open} onClick={() => setOpen(!open)}>{icon}</button>
            {open && (
                <div style={{ position: 'absolute', right: 40, top: 0, width: 240, maxHeight: '60vh', overflowY: 'auto', zIndex: 20, borderRadius: 8, background: P.panel, border: `1px solid ${P.border}`, padding: '4px 12px 10px', fontSize: 12, colorScheme: 'dark' }}>
                    {children}
                </div>
            )}
        </div>
    );
}

function LayersMenu({ radar, t }) {
    const { layers, showGrenades, killFeed } = radar.state;
    return (
        <>
            <div style={sectionTitle}>{t('layers.title')}</div>
            <label style={row}><input type="checkbox" checked={layers.trails} onChange={() => radar.toggleLayer('trails')} />{t('layers.trails')}</label>
            <label style={row}><input type="checkbox" checked={showGrenades} onChange={radar.toggleGrenades} />{t('layers.grenades')}</label>
            <label style={row}><input type="checkbox" checked={killFeed} onChange={radar.toggleKillFeed} />{t('layers.killFeed')}</label>
        </>
    );
}

function HeatMenu({ radar, t }) {
    const { heat, match } = radar.state;
    const teams = [['all', t('heat.bothTeams')], ['0', match.squads[0].name], ['1', match.squads[1].name]];
    const sides = [['all', t('heat.bothSides')], ['att', t('heat.attackOnly')], ['def', t('heat.defenceOnly')]];
    return (
        <>
            <div style={sectionTitle}>{t('heat.title')}</div>
            {HEAT_TYPES.map((type) => <label key={type} style={row}><input type="radio" name="demo-radar-heat" checked={heat.type === type} onChange={() => radar.setHeat(type)} />{t('heat.' + type)}</label>)}
            <div style={sectionTitle}>{t('heat.team')}</div>
            {teams.map(([value, label]) => <label key={value} style={row}><input type="radio" name="demo-radar-heat-team" checked={heat.team === value} onChange={() => radar.updateHeat({ team: value })} />{label}</label>)}
            <div style={sectionTitle}>{t('heat.side')}</div>
            {sides.map(([value, label]) => <label key={value} style={row}><input type="radio" name="demo-radar-heat-side" checked={heat.side === value} onChange={() => radar.updateHeat({ side: value })} />{label}</label>)}
            <div style={sectionTitle}>{t('heat.player')}</div>
            <select aria-label={t('heat.player')} style={{ ...select, width: '100%' }} value={heat.player} onChange={(event) => radar.updateHeat({ player: Number(event.target.value) })}>
                <option value={-1}>{t('heat.allPlayers')}</option>
                {match.players.filter((p) => p.squad >= 0).map((p) => <option key={p.cn} value={p.cn}>{p.name}</option>)}
            </select>
            <label style={{ ...row, justifyContent: 'space-between', marginTop: 8 }}>{t('heat.radius')}<input type="range" min="4" max="40" value={heat.radius} onChange={(event) => radar.updateHeat({ radius: Number(event.target.value) })} /></label>
            <label style={{ ...row, justifyContent: 'space-between' }}>{t('heat.intensity')}<input type="range" min="1" max="40" value={heat.gain} onChange={(event) => radar.updateHeat({ gain: Number(event.target.value) })} /></label>
            <label style={row}><input type="checkbox" checked={heat.players} onChange={(event) => radar.updateHeat({ players: event.target.checked })} />{t('heat.keepPlayers')}</label>
        </>
    );
}

function Controls({ radar, t, onFullscreen }) {
    const { match, playing, speed, range, time, fullscreen } = radar.state;
    const timeline = useRef(null);

    useLayoutEffect(() => {
        const element = timeline.current;
        let seeking = false;
        const seekFrom = (event) => {
            const rect = element.getBoundingClientRect();
            radar.timelineSeek(event.clientX - rect.left, rect.width);
        };
        const onDown = (event) => { seeking = true; seekFrom(event); };
        const onMove = (event) => { if (seeking) seekFrom(event); };
        const onUp = () => { seeking = false; };
        radar.attachCanvas('timelineCanvas', element);
        element.addEventListener('pointerdown', onDown);
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        return () => {
            radar.detachCanvas('timelineCanvas');
            element.removeEventListener('pointerdown', onDown);
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
        };
    }, [radar]);

    const roundName = (round) => (round.knife ? t('panel.knifeRound') : t('panel.round', { label: round.label }));
    const control = (label, symbol, onClick) => <button type="button" style={{ ...iconButton(), background: 'transparent', border: 'none' }} title={label} aria-label={label} onClick={onClick}>{symbol}</button>;

    return (
        <div style={{ background: P.panel, borderTop: `1px solid ${P.border}` }}>
            <div style={{ padding: '12px 16px 0' }}>
                <canvas ref={timeline} title={t('controls.hint')} style={{ display: 'block', width: '100%', height: 116, cursor: 'pointer', touchAction: 'none' }} />
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '10px 16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                    {control(t('controls.previousRound'), '⏮\uFE0E', () => radar.jumpRound(-1))}
                    {control(t('controls.back'), '«', () => radar.seek(radar.currentTime() - SKIP_MS))}
                    <button type="button" title={t('controls.play')} aria-label={t('controls.play')} aria-pressed={playing} onClick={radar.togglePlay}
                        style={{ width: 40, height: 40, margin: '0 4px', borderRadius: '50%', border: 'none', background: P.accent, color: '#07110a', fontSize: 15, cursor: 'pointer' }}>{playing ? '❚❚' : '▶\uFE0E'}</button>
                    {control(t('controls.forward'), '»', () => radar.seek(radar.currentTime() + SKIP_MS))}
                    {control(t('controls.nextRound'), '⏭\uFE0E', () => radar.jumpRound(1))}
                </div>
                <span style={{ fontFamily: 'monospace', fontSize: 12, color: P.muted }}><b style={{ color: P.text }}>{formatClock(time)}</b> / {formatClock(match.t1 - match.t0)}</span>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginLeft: 'auto' }}>
                    <div role="group" style={{ display: 'inline-flex', gap: 2, border: `1px solid ${P.border}`, borderRadius: 6, padding: 2 }}>
                        {SPEEDS.map((value) => (
                            <button key={value} type="button" aria-pressed={speed === value} onClick={() => radar.setSpeed(value)}
                                style={{ padding: '3px 8px', borderRadius: 4, border: 'none', cursor: 'pointer', fontSize: 11, fontWeight: 600, background: speed === value ? P.accentDim : 'transparent', color: speed === value ? P.accent : P.muted }}>{value}x</button>
                        ))}
                    </div>
                    <select aria-label={t('controls.range')} title={t('controls.range')} style={{ ...select, maxWidth: 220 }} value={range} onChange={(event) => radar.setRange(Number(event.target.value))}>
                        <option value={-1}>{t('controls.entireMatch')}</option>
                        {match.rounds.map((round, index) => (
                            <option key={index} value={index}>{round.winnerSquad >= 0 ? `${roundName(round)} - ${match.squads[round.winnerSquad].name}` : roundName(round)}</option>
                        ))}
                    </select>
                    {control(t('controls.fullscreen'), fullscreen ? '⤡' : '⤢', onFullscreen)}
                </div>
            </div>
        </div>
    );
}

function Stats({ radar, t }) {
    const cell = { padding: '6px 10px', textAlign: 'center' };
    return (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))', gap: 12 }}>
            {radar.state.stats.map((team) => (
                <div key={team.squad} style={{ border: `1px solid ${P.border}`, borderRadius: 10, overflow: 'hidden' }}>
                    <h3 style={{ margin: 0, padding: '10px 16px', borderBottom: `1px solid ${P.border}`, fontSize: 13, color: teamColor(team.squad) }}>
                        {team.name} <span style={{ fontSize: 11, fontWeight: 500, color: P.muted }}>{t('stats.roundsWon', { count: team.wins })}</span>
                    </h3>
                    <div style={{ overflowX: 'auto' }}>
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                            <thead>
                                <tr style={{ color: P.muted, fontSize: 10, textTransform: 'uppercase', letterSpacing: 1 }}>
                                    <th style={{ ...cell, textAlign: 'left', paddingLeft: 16 }}>{t('stats.player')}</th>
                                    {STAT_COLUMNS.map((column) => <th key={column} style={cell}>{t('stats.' + column)}</th>)}
                                </tr>
                            </thead>
                            <tbody>
                                {team.rows.map((r) => (
                                    <tr key={r.cn} style={{ borderTop: `1px solid ${P.border}` }}>
                                        <td style={{ ...cell, textAlign: 'left', paddingLeft: 16 }}>
                                            <button type="button" onClick={(event) => radar.openPopover(r.cn, event.clientX, event.clientY)}
                                                style={{ background: 'none', border: 'none', padding: 0, color: P.text, fontWeight: 600, cursor: 'pointer', textAlign: 'left' }}>{r.name}</button>
                                        </td>
                                        <td style={cell}>{r.kills}</td>
                                        <td style={{ ...cell, color: P.muted }}>{r.deaths}</td>
                                        <td style={{ ...cell, color: r.diff > 0 ? P.accent : r.diff < 0 ? P.danger : P.faint }}>{r.diff > 0 ? '+' : ''}{r.diff}</td>
                                        <td style={cell}>{r.kd}</td>
                                        <td style={{ ...cell, color: P.muted }}>{r.headshotPercent}%</td>
                                        <td style={{ ...cell, color: P.muted }}>{r.entries}</td>
                                        <td style={{ ...cell, color: P.muted }}>{r.grenades}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            ))}
        </div>
    );
}

function PlayerPopover({ radar, t }) {
    const popover = radar.state.popover;
    const element = useRef(null);
    const [position, setPosition] = useState({ left: 0, top: 0 });

    useLayoutEffect(() => {
        if (!popover) return;
        const height = element.current?.offsetHeight || 0;
        setPosition({ left: Math.max(8, Math.min(window.innerWidth - 300, popover.x - 290)), top: Math.max(8, Math.min(window.innerHeight - height - 10, popover.y)) });
    }, [popover]);
    useEffect(() => {
        if (!popover) return undefined;
        const onClick = (event) => { if (!element.current?.contains(event.target)) radar.closePopover(); };
        document.addEventListener('click', onClick, true);
        return () => document.removeEventListener('click', onClick, true);
    }, [popover, radar]);
    if (!popover) return null;

    const rows = [
        [t('popover.kills'), popover.kills], [t('popover.deaths'), popover.deaths], [t('popover.kd'), popover.kd],
        [t('popover.headshots'), `${popover.headshots} (${popover.headshotPercent}%)`],
        [t('popover.grenades'), `${popover.frags} / ${popover.flashes} / ${popover.smokes}`],
        ...(popover.shots ? [[t('popover.shots'), popover.shots]] : []),
    ];
    return (
        <div ref={element} role="dialog" aria-label={popover.name} style={{ position: 'fixed', left: position.left, top: position.top, zIndex: 50, width: 280, borderRadius: 10, background: P.panel, border: `1px solid ${P.border}`, boxShadow: '0 10px 30px rgba(0,0,0,0.5)', padding: 16, fontSize: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                <strong style={{ color: teamColor(popover.squad), overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{popover.name}</strong>
                <button type="button" aria-label={t('close')} title={t('close')} style={{ ...plainButton, border: 'none', color: P.muted }} onClick={radar.closePopover}>✕</button>
            </div>
            <dl style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '3px 12px', margin: 0 }}>
                {rows.map(([label, value]) => [<dt key={label + 't'} style={{ color: P.muted }}>{label}</dt>, <dd key={label + 'd'} style={{ margin: 0, textAlign: 'right', fontWeight: 600 }}>{value}</dd>])}
            </dl>
            {popover.weapons.length > 0 && (
                <div style={{ marginTop: 10, paddingTop: 10, borderTop: `1px solid ${P.border}` }}>
                    {popover.weapons.map((weapon) => <div key={weapon.name} style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: P.muted }}>{weapon.name}</span><span>{weapon.count}</span></div>)}
                </div>
            )}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                {[['presence', 'positionHeat'], ['kills', 'killHeat'], ['deaths', 'deathHeat']].map(([type, label]) => (
                    <button key={type} type="button" onClick={() => radar.heatForPlayer(popover.cn, type)}
                        style={{ ...plainButton, borderColor: P.accent, color: P.accent, background: P.accentDim, fontSize: 11 }}>{t('popover.' + label)}</button>
                ))}
            </div>
        </div>
    );
}
