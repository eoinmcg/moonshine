/* Mobile touch controls (left/right buttons) for Mimi Moonshine */
(function () {
    'use strict';

    var leftPointers = new Set();
    var rightPointers = new Set();
    var lastDir = null;
    var controlsEl = null;
    var leftBtn = null;
    var rightBtn = null;
    var isTouchCapable = (
        ('ontouchstart' in window) ||
        (navigator.maxTouchPoints > 0) ||
        (window.matchMedia && window.matchMedia('(pointer: coarse)').matches)
    );
    var controlsVisible = false;

    function getDirection() {
        var hasLeft = leftPointers.size > 0;
        var hasRight = rightPointers.size > 0;
        if (hasLeft && hasRight) {
            return lastDir;
        }
        if (hasLeft) {
            return 'left';
        }
        if (hasRight) {
            return 'right';
        }
        return null;
    }

    function syncButtonClasses() {
        if (leftBtn) {
            leftBtn.classList.toggle('active', leftPointers.size > 0);
        }
        if (rightBtn) {
            rightBtn.classList.toggle('active', rightPointers.size > 0);
        }
    }

    function clearInputs() {
        if (leftPointers.size === 0 && rightPointers.size === 0) {
            return;
        }
        leftPointers.clear();
        rightPointers.clear();
        lastDir = null;
        syncButtonClasses();
    }

    function setControlsVisible(visible) {
        var shouldShow = Boolean(visible && isTouchCapable);
        if (shouldShow === controlsVisible) {
            return;
        }
        controlsVisible = shouldShow;
        if (controlsEl) {
            controlsEl.classList.toggle('visible', shouldShow);
            controlsEl.setAttribute('aria-hidden', shouldShow ? 'false' : 'true');
        }
        if (!shouldShow) {
            clearInputs();
        }
    }

    function bindButton(btn, dir, pointerSet) {
        if (!btn) {
            return;
        }

        btn.addEventListener('pointerdown', function (e) {
            e.preventDefault();
            e.stopPropagation();
            if (e.pointerType === 'touch') {
                isTouchCapable = true;
            }
            if (btn.setPointerCapture) {
                try {
                    btn.setPointerCapture(e.pointerId);
                } catch (_) {
                    // Ignore if capture is unsupported for this pointer
                }
            }
            pointerSet.add(e.pointerId);
            lastDir = dir;
            syncButtonClasses();
        }, { passive: false });

        function releasePointer(e) {
            e.preventDefault();
            e.stopPropagation();
            pointerSet.delete(e.pointerId);
            if (pointerSet.size === 0 && lastDir === dir) {
                lastDir = null;
            }
            syncButtonClasses();
        }

        btn.addEventListener('pointerup', releasePointer, { passive: false });
        btn.addEventListener('pointercancel', releasePointer, { passive: false });
        btn.addEventListener('lostpointercapture', function (e) {
            pointerSet.delete(e.pointerId);
            if (pointerSet.size === 0 && lastDir === dir) {
                lastDir = null;
            }
            syncButtonClasses();
        });

        // Prevent iOS Safari callouts, double-tap zoom, and stray canvas touchstart
        btn.addEventListener('touchstart', function (e) {
            e.preventDefault();
            e.stopPropagation();
        }, { passive: false });

        btn.addEventListener('contextmenu', function (e) {
            e.preventDefault();
        });
    }

    function initDom() {
        controlsEl = document.getElementById('mobile-controls');
        leftBtn = document.getElementById('btn-left');
        rightBtn = document.getElementById('btn-right');

        bindButton(leftBtn, 'left', leftPointers);
        bindButton(rightBtn, 'right', rightPointers);

        // Enable touch controls on hybrid devices upon first real touch
        window.addEventListener('touchstart', function () {
            isTouchCapable = true;
        }, { once: true, passive: true });

        window.addEventListener('blur', clearInputs);
        document.addEventListener('visibilitychange', function () {
            if (document.hidden) {
                clearInputs();
            }
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initDom);
    } else {
        initDom();
    }

    // Hook into ImpactJS Base.getInput so our dedicated Left/Right buttons drive
    // touch movement cleanly without the old sticky half-screen canvas touch bug.
    if (window.ig && typeof ig.module === 'function') {
        ig.module('game.mobile-controls')
            .requires('game.base', 'game.states.play')
            .defines(function () {
                Base.inject({
                    getInput: function () {
                        var deadZone = 4;
                        var touchState = ig.input.state('CanvasTouch') || false;
                        var firstTouch = (touchState === true && this.touch.hold === false);

                        this.touch.x = ig.input.mouse.x - (deadZone / 2);
                        this.touch.y = ig.input.mouse.y - (deadZone / 2);
                        this.touch.hold = touchState;
                        this.touch.firstTouch = firstTouch;

                        if (firstTouch) {
                            this.touch.firstX = this.touch.x;
                            this.touch.firstY = this.touch.y;
                        }

                        var isPlaying = (typeof Play !== 'undefined') &&
                            (this instanceof Play) &&
                            !this.gameOver &&
                            !this._paused;

                        setControlsVisible(isPlaying);

                        var dir = isPlaying ? getDirection() : null;
                        this.touch.left = (dir === 'left');
                        this.touch.right = (dir === 'right');
                    }
                });
            });
    }
})();
