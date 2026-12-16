/* Runtime bugfixes, audio unlock/mute, and quality-of-life improvements for Mimi Moonshine */
(function () {
    'use strict';

    var MUTE_KEY = 'moonshine_muted';
    var GAME_OVER_GRACE_MS = 600;
    var isMuted = false;
    var muteBtn = null;

    try {
        isMuted = localStorage.getItem(MUTE_KEY) === '1';
    } catch (_) {
        isMuted = false;
    }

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
            // Ignore storage errors (e.g. private mode quota)
        }
    }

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

    function initMuteButton() {
        muteBtn = document.getElementById('btn-mute');
        if (!muteBtn) {
            return;
        }

        function stopCanvasLeak(e) {
            e.stopPropagation();
        }

        muteBtn.addEventListener('pointerdown', stopCanvasLeak);
        muteBtn.addEventListener('touchstart', stopCanvasLeak, { passive: true });
        muteBtn.addEventListener('mousedown', stopCanvasLeak);
        muteBtn.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            toggleMute();
            muteBtn.blur();
        });

        applyAudioMute();
    }

    // Unlock WebAudio on the first real user gesture across mobile and desktop
    ['pointerdown', 'touchstart', 'mousedown', 'keydown'].forEach(function (evtName) {
        window.addEventListener(evtName, unlockAudio, { passive: true });
    });

    window.addEventListener('keydown', function (e) {
        if (e.key === 'm' || e.key === 'M') {
            if (!e.ctrlKey && !e.metaKey && !e.altKey) {
                toggleMute();
            }
        }
    });

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initMuteButton);
    } else {
        initMuteButton();
    }

    if (window.ig && typeof ig.module === 'function') {
        ig.module('game.patches')
            .requires('impact.sound', 'game.base', 'game.entities.loot', 'game.states.splash', 'game.states.play')
            .defines(function () {
                // 1. Normalize diamond pickup sound path so iOS Safari selects .mp3 cleanly
                if (typeof EntityLoot !== 'undefined' && EntityLoot.prototype && EntityLoot.prototype.sound) {
                    EntityLoot.prototype.sound.path = 'media/sfx/collect.*';
                }

                // 2. Ensure WebAudio unlock calls audioContext.resume() and applies mute volume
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

                // 3. Guard HTML5 audio music playback against autoplay Promise rejections and apply mute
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

                // 4. Stop running obsolete window.scrollTo(0, 1) every frame (60fps)
                if (typeof Base !== 'undefined') {
                    Base.inject({
                        update: function () {
                            this.getInput();
                            ig.Game.prototype.update.call(this);
                        }
                    });
                }

                // 5. Splash: live hiScore reload, clear stale gamepad 'reset' flag, PLAY double-tap guard, and Space key
                if (typeof Splash !== 'undefined') {
                    Splash.inject({
                        init: function () {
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
                        }
                    });
                }

                // 6. Play: live hiScore sync, 0..9 diamond spawning, Game Over grace delay, and A/D/Space keys
                if (typeof Play !== 'undefined') {
                    Play.inject({
                        init: function () {
                            this.hiScore = readHiScore();
                            this._gameOverAt = 0;
                            this.parent();
                            applyAudioMute();
                            ig.input.bind(ig.KEY.A, 'left');
                            ig.input.bind(ig.KEY.D, 'right');
                            ig.input.bind(ig.KEY.SPACE, 'ok');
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
                            var wasGameOver = Boolean(this.gameOver);
                            var inGrace = wasGameOver && (performance.now() - this._gameOverAt < GAME_OVER_GRACE_MS);

                            var savedFirstTouch = false;
                            var savedOkPressed = false;
                            var savedGamepadBtn = false;

                            if (inGrace) {
                                savedFirstTouch = this.touch.firstTouch;
                                savedOkPressed = ig.input.presses.ok;
                                savedGamepadBtn = ig.gamepad.button;
                                this.touch.firstTouch = false;
                                ig.input.presses.ok = false;
                                ig.gamepad.button = false;
                            }

                            this.parent();

                            if (inGrace) {
                                ig.input.presses.ok = savedOkPressed;
                                ig.gamepad.button = savedGamepadBtn;
                                if (savedFirstTouch && !this.touch.firstTouch) {
                                    this.touch.firstTouch = false;
                                }
                            }

                            if (!wasGameOver && this.gameOver) {
                                this._gameOverAt = performance.now();
                                var finalScore = Math.floor(this.score);
                                if (finalScore > this.hiScore) {
                                    writeHiScore(finalScore);
                                    this.hiScore = finalScore;
                                }
                            }
                        }
                    });
                }
            });
    }
})();
