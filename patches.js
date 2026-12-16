/* Runtime bugfixes, audio unlock/mute, pause, haptics, wake lock, and QOL improvements for Mimi Moonshine */
(function () {
    'use strict';

    var MUTE_KEY = 'moonshine_muted';
    var HAPTICS_KEY = 'moonshine_haptics';
    var GAME_OVER_GRACE_MS = 600;

    var isTouchCapable = (
        ('ontouchstart' in window) ||
        (navigator.maxTouchPoints > 0) ||
        (window.matchMedia && window.matchMedia('(pointer: coarse)').matches)
    );
    var supportsVibrate = typeof navigator.vibrate === 'function';

    var isMuted = false;
    var hapticsEnabled = supportsVibrate;
    var wakeLockSentinel = null;
    var wakeLockRequested = false;

    var muteBtn = null;
    var pauseBtn = null;
    var hapticsBtn = null;
    var pauseOverlay = null;
    var resumeBtn = null;
    var pauseTitleBtn = null;
    var gameOverActions = null;
    var gameOverTitleBtn = null;
    var desktopHint = null;

    try {
        isMuted = localStorage.getItem(MUTE_KEY) === '1';
    } catch (_) {
        isMuted = false;
    }

    try {
        var storedHaptics = localStorage.getItem(HAPTICS_KEY);
        if (storedHaptics !== null) {
            hapticsEnabled = storedHaptics === '1';
        }
    } catch (_) {
        hapticsEnabled = supportsVibrate;
    }

    // Public config flag for toggling haptic feedback programmatically or via UI
    window.MOONSHINE_CONFIG = {
        get haptics() {
            return hapticsEnabled;
        },
        set haptics(val) {
            setHaptics(Boolean(val));
        },
        setHaptics: setHaptics,
        toggleHaptics: toggleHaptics
    };

    function readHiScore() {
        try {
            var raw = localStorage.getItem('hiScore');
            if (raw === null || raw === '') {
                return 200;
            }
            var parsed = parseInt(raw, 10);
            return isFinite(parsed) ? Math.max(0, parsed) : 200;
        } catch (_) {
            return 200;
        }
    }

    function writeHiScore(score) {
        try {
            localStorage.setItem('hiScore', String(Math.max(0, Math.floor(score))));
        } catch (_) {
            // Ignore storage errors
        }
    }

    // --- Haptics ---
    function syncHapticsButton() {
        if (!hapticsBtn) {
            return;
        }
        hapticsBtn.hidden = !(supportsVibrate && isTouchCapable);
        hapticsBtn.classList.toggle('disabled', !hapticsEnabled);
        hapticsBtn.setAttribute('aria-pressed', hapticsEnabled ? 'true' : 'false');
        hapticsBtn.setAttribute('aria-label', hapticsEnabled ? 'Disable haptic feedback' : 'Enable haptic feedback');
    }

    function setHaptics(enabled) {
        hapticsEnabled = Boolean(enabled);
        try {
            localStorage.setItem(HAPTICS_KEY, hapticsEnabled ? '1' : '0');
        } catch (_) {
            // Ignore storage errors
        }
        syncHapticsButton();
    }

    function toggleHaptics() {
        setHaptics(!hapticsEnabled);
        if (hapticsEnabled) {
            triggerHaptic(15);
        }
    }

    function triggerHaptic(pattern) {
        if (!hapticsEnabled || !supportsVibrate) {
            return;
        }
        try {
            navigator.vibrate(pattern);
        } catch (_) {
            // Ignore blocked vibration calls
        }
    }

    // --- Audio unlock & mute ---
    function applyAudioMute() {
        var vol = isMuted ? 0 : 1;
        if (window.ig) {
            if (ig.soundManager) {
                ig.soundManager.volume = vol;
                var clips = ig.soundManager.clips || {};
                for (var key in clips) {
                    if (!Object.prototype.hasOwnProperty.call(clips, key)) {
                        continue;
                    }
                    var clip = clips[key];
                    if (clip && clip.gain && clip.gain.gain) {
                        clip.gain.gain.value = vol;
                    } else if (Array.isArray(clip)) {
                        for (var i = 0; i < clip.length; i++) {
                            clip[i].volume = vol;
                            clip[i].muted = isMuted;
                        }
                    }
                }
            }
            if (ig.music) {
                ig.music.volume = vol;
                var tracks = ig.music.tracks || [];
                for (var t = 0; t < tracks.length; t++) {
                    tracks[t].volume = vol;
                    tracks[t].muted = isMuted;
                }
                if (ig.music.currentTrack) {
                    ig.music.currentTrack.volume = vol;
                    ig.music.currentTrack.muted = isMuted;
                }
            }
        }
        if (muteBtn) {
            muteBtn.classList.toggle('muted', isMuted);
            muteBtn.setAttribute('aria-pressed', isMuted ? 'true' : 'false');
            muteBtn.setAttribute('aria-label', isMuted ? 'Unmute sound' : 'Mute sound');
        }
    }

    function toggleMute() {
        isMuted = !isMuted;
        try {
            localStorage.setItem(MUTE_KEY, isMuted ? '1' : '0');
        } catch (_) {
            // Ignore storage errors
        }
        unlockAudio();
        applyAudioMute();
    }

    function unlockAudio() {
        if (!window.ig || !ig.soundManager) {
            return;
        }
        var ctx = ig.soundManager.audioContext;
        if (ctx && ctx.state === 'suspended' && typeof ctx.resume === 'function') {
            ctx.resume().catch(function () {});
        }
        applyAudioMute();
    }

    // --- Screen Wake Lock ---
    function acquireWakeLock() {
        if (!('wakeLock' in navigator) || !navigator.wakeLock || wakeLockSentinel || wakeLockRequested || document.hidden) {
            return;
        }
        wakeLockRequested = true;
        navigator.wakeLock.request('screen').then(function (sentinel) {
            wakeLockRequested = false;
            wakeLockSentinel = sentinel;
            sentinel.addEventListener('release', function () {
                if (wakeLockSentinel === sentinel) {
                    wakeLockSentinel = null;
                }
            });
            // If game paused or ended while request was in-flight, release immediately
            if (!isActivelyPlaying()) {
                releaseWakeLock();
            }
        }).catch(function () {
            wakeLockRequested = false;
        });
    }

    function releaseWakeLock() {
        if (!wakeLockSentinel) {
            return;
        }
        var s = wakeLockSentinel;
        wakeLockSentinel = null;
        try {
            s.release().catch(function () {});
        } catch (_) {
            // Ignore release errors
        }
    }

    // --- Game state helpers & Pause ---
    function isPlayState() {
        return Boolean(window.ig && ig.game && typeof Play !== 'undefined' && (ig.game instanceof Play));
    }

    function isActivelyPlaying() {
        return isPlayState() && !ig.game.gameOver && !ig.game._paused;
    }

    function syncOverlays() {
        var inPlay = isPlayState();
        var gameOver = inPlay && Boolean(ig.game.gameOver);
        var paused = inPlay && !gameOver && Boolean(ig.game._paused);
        var inSplash = Boolean(window.ig && ig.game && typeof Splash !== 'undefined' && (ig.game instanceof Splash));

        if (pauseBtn) {
            pauseBtn.hidden = !(inPlay && !gameOver);
            pauseBtn.classList.toggle('paused', paused);
            pauseBtn.setAttribute('aria-pressed', paused ? 'true' : 'false');
            pauseBtn.setAttribute('aria-label', paused ? 'Resume game' : 'Pause game');
        }

        if (pauseOverlay) {
            pauseOverlay.classList.toggle('visible', paused);
            pauseOverlay.setAttribute('aria-hidden', paused ? 'false' : 'true');
        }

        if (gameOverActions) {
            gameOverActions.classList.toggle('visible', gameOver);
            gameOverActions.setAttribute('aria-hidden', gameOver ? 'false' : 'true');
        }

        if (desktopHint) {
            var showHint = inSplash && !isTouchCapable;
            desktopHint.classList.toggle('visible', showHint);
            desktopHint.setAttribute('aria-hidden', showHint ? 'false' : 'true');
        }

        if (inPlay && !gameOver && !paused) {
            acquireWakeLock();
        } else {
            releaseWakeLock();
        }
    }

    function setPaused(paused) {
        if (!isPlayState() || ig.game.gameOver) {
            if (window.ig && ig.Timer) {
                ig.Timer.timeScale = 1;
            }
            syncOverlays();
            return;
        }
        var next = Boolean(paused);
        if (Boolean(ig.game._paused) === next) {
            syncOverlays();
            return;
        }
        ig.game._paused = next;
        if (ig.Timer) {
            ig.Timer.timeScale = next ? 0 : 1;
        }
        syncOverlays();
    }

    function togglePause() {
        if (!isPlayState() || ig.game.gameOver) {
            return;
        }
        setPaused(!ig.game._paused);
    }

    function goToTitle() {
        if (!window.ig || !ig.system || typeof Splash === 'undefined') {
            return;
        }
        if (ig.Timer) {
            ig.Timer.timeScale = 1;
        }
        if (ig.game) {
            ig.game._paused = false;
        }
        if (ig.music) {
            ig.music.stop();
        }
        ig.system.setGame(Splash);
        syncOverlays();
    }

    // --- DOM bindings ---
    function stopCanvasLeak(e) {
        e.stopPropagation();
    }

    function wireHudButton(btn, onClick) {
        if (!btn) {
            return;
        }
        btn.addEventListener('pointerdown', stopCanvasLeak);
        btn.addEventListener('touchstart', stopCanvasLeak, { passive: true });
        btn.addEventListener('mousedown', stopCanvasLeak);
        btn.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            onClick();
            btn.blur();
        });
    }

    function initDom() {
        muteBtn = document.getElementById('btn-mute');
        pauseBtn = document.getElementById('btn-pause');
        hapticsBtn = document.getElementById('btn-haptics');
        pauseOverlay = document.getElementById('pause-overlay');
        resumeBtn = document.getElementById('btn-resume');
        pauseTitleBtn = document.getElementById('btn-pause-title');
        gameOverActions = document.getElementById('gameover-actions');
        gameOverTitleBtn = document.getElementById('btn-gameover-title');
        desktopHint = document.getElementById('desktop-hint');

        wireHudButton(muteBtn, toggleMute);
        wireHudButton(pauseBtn, togglePause);
        wireHudButton(hapticsBtn, toggleHaptics);
        wireHudButton(resumeBtn, function () { setPaused(false); });
        wireHudButton(pauseTitleBtn, goToTitle);
        wireHudButton(gameOverTitleBtn, goToTitle);

        if (pauseOverlay) {
            pauseOverlay.addEventListener('pointerdown', stopCanvasLeak);
            pauseOverlay.addEventListener('touchstart', stopCanvasLeak, { passive: true });
            pauseOverlay.addEventListener('click', function (e) {
                e.stopPropagation();
                if (e.target === pauseOverlay) {
                    setPaused(false);
                }
            });
        }

        window.addEventListener('touchstart', function () {
            isTouchCapable = true;
            syncHapticsButton();
            syncOverlays();
        }, { once: true, passive: true });

        applyAudioMute();
        syncHapticsButton();
        syncOverlays();
    }

    // Unlock WebAudio on the first real user gesture across mobile and desktop
    ['pointerdown', 'touchstart', 'mousedown', 'keydown'].forEach(function (evtName) {
        window.addEventListener(evtName, unlockAudio, { passive: true });
    });

    // Global keyboard shortcuts (M = mute, P / Escape = pause)
    window.addEventListener('keydown', function (e) {
        if (e.ctrlKey || e.metaKey || e.altKey) {
            return;
        }
        if (e.key === 'm' || e.key === 'M') {
            toggleMute();
        } else if (e.key === 'p' || e.key === 'P' || e.key === 'Escape') {
            if (isPlayState() && !ig.game.gameOver) {
                e.preventDefault();
                togglePause();
            }
        }
    });

    // Auto-pause when switching tabs/apps or losing focus; re-acquire wake lock when returning
    document.addEventListener('visibilitychange', function () {
        if (document.hidden) {
            if (isActivelyPlaying()) {
                setPaused(true);
            } else {
                releaseWakeLock();
            }
        } else if (isActivelyPlaying()) {
            acquireWakeLock();
        }
    });

    window.addEventListener('blur', function () {
        if (isActivelyPlaying()) {
            setPaused(true);
        }
    });

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initDom);
    } else {
        initDom();
    }

    // --- ImpactJS runtime patches ---
    if (window.ig && typeof ig.module === 'function') {
        ig.module('game.patches')
            .requires('impact.sound', 'game.base', 'game.entities.player', 'game.entities.loot', 'game.states.splash', 'game.states.play')
            .defines(function () {
                // 1. Normalize diamond pickup sound path & add pickup haptic
                if (typeof EntityLoot !== 'undefined' && EntityLoot.prototype) {
                    if (EntityLoot.prototype.sound) {
                        EntityLoot.prototype.sound.path = 'media/sfx/collect.*';
                    }
                    EntityLoot.inject({
                        pickup: function () {
                            triggerHaptic(12);
                            this.parent();
                        }
                    });
                }

                // 2. Player: subtle landing haptic + seamless horizontal screen wrap
                if (typeof EntityPlayer !== 'undefined') {
                    function hasSolidTile(cmap, x, y, w, h) {
                        if (!cmap || !cmap.data || !cmap.tilesize) {
                            return false;
                        }
                        var ts = cmap.tilesize;
                        var firstX = Math.floor(x / ts);
                        var lastX = Math.floor((x + w - 0.01) / ts);
                        var firstY = Math.max(0, Math.floor(y / ts));
                        var lastY = Math.min(cmap.height - 1, Math.floor((y + h - 0.01) / ts));
                        for (var ty = firstY; ty <= lastY; ty++) {
                            var row = cmap.data[ty];
                            if (!row) {
                                continue;
                            }
                            for (var tx = firstX; tx <= lastX; tx++) {
                                if (tx >= 0 && tx < cmap.width && row[tx]) {
                                    return true;
                                }
                            }
                        }
                        return false;
                    }

                    EntityPlayer.inject({
                        update: function () {
                            this.parent();

                            var w = ig.system.width;
                            var cmap = ig.game && ig.game.collisionMap;

                            if (this.pos.x < 0) {
                                var wrappedRight = this.pos.x + w;
                                if (hasSolidTile(cmap, wrappedRight, this.pos.y, this.size.x, this.size.y)) {
                                    this.pos.x = 0;
                                    if (this.vel.x < 0) {
                                        this.vel.x = 0;
                                    }
                                } else if (this.pos.x < -this.size.x / 2) {
                                    this.pos.x = wrappedRight;
                                }
                            } else if (this.pos.x + this.size.x > w) {
                                var wrappedLeft = this.pos.x - w;
                                if (hasSolidTile(cmap, wrappedLeft, this.pos.y, this.size.x, this.size.y)) {
                                    this.pos.x = w - this.size.x;
                                    if (this.vel.x > 0) {
                                        this.vel.x = 0;
                                    }
                                } else if (this.pos.x > w - this.size.x / 2) {
                                    this.pos.x = wrappedLeft;
                                }
                            }
                        },

                        draw: function () {
                            this.parent();
                            if (!this.currentAnim) {
                                return;
                            }
                            var w = ig.system.width;
                            var drawX = this.pos.x - this.offset.x - ig.game._rscreen.x;
                            var drawY = this.pos.y - this.offset.y - ig.game._rscreen.y;
                            if (this.pos.x < 0) {
                                this.currentAnim.draw(drawX + w, drawY);
                            } else if (this.pos.x + this.size.x > w) {
                                this.currentAnim.draw(drawX - w, drawY);
                            }
                        },

                        handleMovementTrace: function (res) {
                            if (res && res.collision && res.collision.y && this.vel.y > 32) {
                                triggerHaptic(8);
                            }
                            this.parent(res);
                        }
                    });
                }

                // 3. Ensure WebAudio unlock calls audioContext.resume() and applies mute volume
                if (ig.SoundManager) {
                    ig.SoundManager.inject({
                        init: function () {
                            this.parent();
                            this.volume = isMuted ? 0 : 1;
                        },
                        unlockWebAudio: function () {
                            if (this.audioContext && this.audioContext.state === 'suspended' && typeof this.audioContext.resume === 'function') {
                                this.audioContext.resume().catch(function () {});
                            }
                            this.parent();
                        }
                    });
                }

                // 4. Guard HTML5 audio music playback against autoplay Promise rejections and apply mute
                if (ig.Music) {
                    var origMusicPlay = ig.Music.prototype.play;
                    ig.Music.prototype.play = function (name) {
                        this.volume = isMuted ? 0 : 1;
                        var prevTrack = this.currentTrack;
                        if (name && this.namedTracks[name]) {
                            prevTrack = this.namedTracks[name];
                        }
                        if (prevTrack && typeof prevTrack.play === 'function') {
                            prevTrack.muted = isMuted;
                            var origPlay = prevTrack.play;
                            prevTrack.play = function () {
                                try {
                                    var p = origPlay.apply(this, arguments);
                                    if (p && typeof p.catch === 'function') {
                                        p.catch(function () {});
                                    }
                                    return p;
                                } catch (_) {
                                    return undefined;
                                }
                            };
                            try {
                                return origMusicPlay.apply(this, arguments);
                            } finally {
                                prevTrack.play = origPlay;
                            }
                        }
                        return origMusicPlay.apply(this, arguments);
                    };
                }

                // 5. Stop running obsolete window.scrollTo(0, 1) every frame (60fps)
                if (typeof Base !== 'undefined') {
                    Base.inject({
                        update: function () {
                            this.getInput();
                            ig.Game.prototype.update.call(this);
                        }
                    });
                }

                // 6. Splash: live hiScore reload, clear stale gamepad 'reset' flag, PLAY double-tap guard, Space key, desktop hint
                if (typeof Splash !== 'undefined') {
                    Splash.inject({
                        init: function () {
                            if (ig.Timer) {
                                ig.Timer.timeScale = 1;
                            }
                            if (ig.gamepad && ig.gamepad.button === 'reset') {
                                ig.gamepad.button = false;
                            }
                            this.hiScore = readHiScore();
                            this.parent();
                            applyAudioMute();
                            ig.input.bind(ig.KEY.SPACE, 'ok');

                            if (this.playButton && typeof this.playButton.callback === 'function') {
                                var origCb = this.playButton.callback;
                                var started = false;
                                this.playButton.callback = function () {
                                    if (started) {
                                        return;
                                    }
                                    started = true;
                                    origCb.apply(this, arguments);
                                };
                            }
                            syncOverlays();
                        }
                    });
                }

                // 7. Play: live hiScore HUD, 0..9 diamond spawning, pause freeze, instant Play Again, haptics, wake lock, A/D/Space keys
                if (typeof Play !== 'undefined') {
                    var hudFont = null;
                    var hudHiFont = null;

                    Play.inject({
                        init: function () {
                            if (ig.Timer) {
                                ig.Timer.timeScale = 1;
                            }
                            this.hiScore = readHiScore();
                            this._gameOverAt = 0;
                            this._paused = false;
                            this.parent();
                            applyAudioMute();
                            ig.input.bind(ig.KEY.A, 'left');
                            ig.input.bind(ig.KEY.D, 'right');
                            ig.input.bind(ig.KEY.SPACE, 'ok');
                            syncOverlays();
                        },

                        checkCombo: function (color, pos) {
                            var prevLen = this.diamondStreak.length;
                            this.parent(color, pos);
                            if (this.diamondStreak.length > prevLen && this.diamondStreak.length % 3 === 0) {
                                triggerHaptic([15, 35, 25]);
                            }
                        },

                        placeLoot: function () {
                            var i, tile;
                            var cols = (this.bgmap && this.bgmap[0]) ? this.bgmap[0].length : 10;
                            for (i = 0; i < 12; i++) {
                                tile = Math.floor(Math.random() * cols);
                                if (
                                    this.bgmap[this.bgmap.length - 1][tile] &&
                                    !this.bgmap[this.bgmap.length - 2][tile]
                                ) {
                                    var y = (this.bgmap.length - 1) * 16;
                                    var x = tile * 16 + 1;
                                    this.spawnEntity(EntityLoot, x, y);
                                    return;
                                }
                            }
                        },

                        update: function () {
                            if (this._paused) {
                                // Keep input state fresh (for hiding mobile buttons) without advancing gameplay
                                this.getInput();
                                return;
                            }

                            var wasGameOver = Boolean(this.gameOver);

                            if (wasGameOver) {
                                // Keep the player on Game Over until they choose to retry or go to Title
                                if (this.switchSplash && typeof this.switchSplash.set === 'function') {
                                    this.switchSplash.set(9999);
                                }

                                var elapsed = performance.now() - this._gameOverAt;
                                var wantsRetry = Boolean(
                                    this.touch.firstTouch ||
                                    (ig.gamepad && ig.gamepad.button !== false) ||
                                    ig.input.pressed('ok')
                                );

                                if (elapsed >= GAME_OVER_GRACE_MS && wantsRetry) {
                                    if (ig.gamepad) {
                                        ig.gamepad.button = false;
                                    }
                                    ig.system.setGame(Play);
                                    return;
                                }

                                // Suppress original Play.update auto-switch to Splash
                                var savedFirstTouch = this.touch.firstTouch;
                                var savedOk = ig.input.presses.ok;
                                var savedGp = ig.gamepad ? ig.gamepad.button : false;
                                this.touch.firstTouch = false;
                                ig.input.presses.ok = false;
                                if (ig.gamepad) {
                                    ig.gamepad.button = false;
                                }
                                this.parent();
                                ig.input.presses.ok = savedOk;
                                if (ig.gamepad) {
                                    ig.gamepad.button = savedGp;
                                }
                                if (savedFirstTouch && !this.touch.firstTouch) {
                                    this.touch.firstTouch = false;
                                }
                                return;
                            }

                            this.parent();

                            if (!wasGameOver && this.gameOver) {
                                this._gameOverAt = performance.now();
                                var finalScore = Math.floor(this.score);
                                if (finalScore > this.hiScore) {
                                    writeHiScore(finalScore);
                                    this.hiScore = finalScore;
                                    this.newHiScore = true;
                                }
                                if (this.switchSplash && typeof this.switchSplash.set === 'function') {
                                    this.switchSplash.set(9999);
                                }
                                triggerHaptic([30, 40, 50]);
                                syncOverlays();
                            }
                        },

                        draw: function () {
                            this.parent();

                            if (!hudFont) {
                                hudFont = (typeof Splash !== 'undefined' && Splash.prototype.smallFontWhite)
                                    ? Splash.prototype.smallFontWhite
                                    : this.font3;
                            }
                            if (!hudHiFont) {
                                hudHiFont = (this.comboFonts && this.comboFonts.yellow)
                                    ? this.comboFonts.yellow
                                    : hudFont;
                            }

                            var currentScore = Math.floor(this.score);
                            var liveBest = Math.max(this.hiScore, currentScore);

                            // Live Hi-Score indicator tucked cleanly below current score
                            var bestLabel = 'HI ' + liveBest;
                            if (this.newHiScore) {
                                hudFont.draw(bestLabel, 20, 26, 0.95, ig.Font.ALIGN.LEFT);
                            } else {
                                hudFont.draw(bestLabel, 20, 26, 0.65, ig.Font.ALIGN.LEFT);
                            }

                            // Crisp Game Over summary + Play Again prompt right under GAME OVER
                            if (this.gameOver) {
                                var cx = ig.system.width / 2;
                                var ctx = ig.system.context;
                                var sc = ig.system.scale;
                                ctx.save();
                                ctx.fillStyle = 'rgba(10, 28, 28, 0.88)';
                                ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
                                ctx.lineWidth = 2;
                                ctx.fillRect(12 * sc, 152 * sc, (ig.system.width - 24) * sc, 60 * sc);
                                ctx.strokeRect(12 * sc, 152 * sc, (ig.system.width - 24) * sc, 60 * sc);
                                ctx.restore();

                                hudFont.draw('SCORE ' + currentScore, cx, 159, 1, ig.Font.ALIGN.CENTER);
                                if (this.newHiScore) {
                                    var pulse = 0.65 + 0.35 * Math.sin(Date.now() * 0.008);
                                    hudHiFont.draw('NEW BEST!', cx, 173, pulse, ig.Font.ALIGN.CENTER);
                                } else {
                                    hudFont.draw('BEST ' + liveBest, cx, 175, 0.85, ig.Font.ALIGN.CENTER);
                                }

                                if (performance.now() - this._gameOverAt >= GAME_OVER_GRACE_MS) {
                                    var prompt = isTouchCapable ? 'TAP TO RETRY' : 'SPACE TO RETRY';
                                    hudFont.draw(prompt, cx, 196, 0.95, ig.Font.ALIGN.CENTER);
                                }
                            }
                        }
                    });
                }
            });
    }
})();
