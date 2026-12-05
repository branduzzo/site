/* Snowfall layer: gravity, gusts and a cursor that drags flakes and sometimes
   melts them. Nothing piles up on the UI any more. Disabled for
   prefers-reduced-motion. */
(function () {
  "use strict";

  if (window.__snowLayer) {
    return;
  }
  window.__snowLayer = true;

  var motion = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  if (motion && motion.matches) {
    return;
  }

  var PUSH_RADIUS = 94;    // cursor wind radius
  var MELT_RADIUS = 62;    // cursor melting radius

  var canvas = document.createElement("canvas");
  canvas.id = "snowLayer";
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:85;display:block";

  var ctx = canvas.getContext("2d");
  if (!ctx) {
    return;
  }

  var printStyle = document.createElement("style");
  printStyle.textContent = "@media print{#snowLayer{display:none!important}}";
  document.head.appendChild(printStyle);

  if (!document.body) {
    return;
  }
  document.body.appendChild(canvas);

  /* flake sprite: bright core, icy halo, transparent edge */
  var sprite = document.createElement("canvas");
  sprite.width = 48;
  sprite.height = 48;
  var sctx = sprite.getContext("2d");
  var grad = sctx.createRadialGradient(24, 24, 0, 24, 24, 24);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.2, "rgba(255,255,255,0.99)");
  grad.addColorStop(0.36, "rgba(238,246,255,0.8)");
  grad.addColorStop(0.62, "rgba(206,226,255,0.26)");
  grad.addColorStop(0.82, "rgba(186,210,255,0.08)");
  grad.addColorStop(1, "rgba(170,200,255,0)");
  sctx.fillStyle = grad;
  sctx.beginPath();
  sctx.arc(24, 24, 24, 0, Math.PI * 2);
  sctx.fill();

  var W = 0;
  var H = 0;
  var dpr = 1;
  var flakes = [];
  var target = 0;
  var wind = 0;
  var last = 0;
  var raf = 0;
  var spawnSlot = 0;

  var px = -9999;
  var py = -9999;
  var pvx = 0;
  var pvy = 0;
  var meltCooldown = 0;

  function clamp(value, min, max) {
    return value < min ? min : value > max ? max : value;
  }

  /* stratified spawn: cycle through columns so the field stays evenly spread
     instead of clumping on one side */
  function nextX() {
    var columns = Math.max(4, Math.round(W / 80));
    var slot = spawnSlot++ % columns;
    return (slot + 0.12 + Math.random() * 0.76) * (W / columns);
  }

  function spawn(f, initial) {
    f.r = 0.7 + Math.random() * 1.9;
    f.x = nextX();
    f.y = initial ? Math.random() * H : -8 - Math.random() * 170;
    f.vy = 0.25 + Math.random() * 0.55;
    f.vt = 0.6 + f.r * 0.3 + Math.random() * 0.55;
    f.amp = 0.12 + Math.random() * 0.5;
    f.spd = 0.0009 + Math.random() * 0.0026;
    f.phase = Math.random() * Math.PI * 2;
    f.a = 0.5 + Math.random() * 0.45;
    f.tw = Math.random() * Math.PI * 2;
    f.tws = 0.0012 + Math.random() * 0.0035;
    f.bx = 0;
    return f;
  }

  function recycle(f) {
    f.y = -8 - Math.random() * 170;
    f.x = nextX();
    f.vy = 0.25 + Math.random() * 0.55;
    f.phase = Math.random() * Math.PI * 2;
    f.bx = 0;
  }

  function simulate(dtMs, now) {
    var dt = dtMs / 16.6667;
    var i;

    /* three gusts with periods of ~15s, ~7s and ~3s: the average is zero over a
       short window, so the field does not slowly drift to one side */
    wind = 0.3 * Math.sin(now * 0.00042) + 0.14 * Math.sin(now * 0.00091 + 2.1) + 0.05 * Math.sin(now * 0.0021);

    var hasPointer = px > -9000;
    var speed = Math.sqrt(pvx * pvx + pvy * pvy);
    pvx *= 0.72;
    pvy *= 0.72;
    if (pvx < 0.15 && pvx > -0.15) {
      pvx = 0;
    }
    if (pvy < 0.15 && pvy > -0.15) {
      pvy = 0;
    }

    if (meltCooldown > 0) {
      meltCooldown -= dt;
    }

    var push2 = PUSH_RADIUS * PUSH_RADIUS;
    var melt2 = MELT_RADIUS * MELT_RADIUS;
    var meltChance = clamp(speed * 0.02, 0, 0.5);

    for (i = 0; i < flakes.length; i++) {
      var f = flakes[i];
      if (!isFinite(f.x) || !isFinite(f.y) || !isFinite(f.r) || f.r <= 0) {
        recycle(f);
        continue;
      }
      f.phase += f.spd * dtMs;
      f.tw += f.tws * dtMs;

      /* wind varies across the width, so gusts move bands of snow instead of
         pushing every flake in lockstep */
      var localWind = wind * (0.55 + 0.45 * Math.sin((f.x / (W || 1)) * 4.4 + now * 0.00011));
      var vx = Math.sin(f.phase) * f.amp + localWind;
      var vy = f.vy;
      if (f.bx) {
        vx += f.bx;
        f.bx *= 0.985;
      }
      f.vy = Math.min(f.vt, f.vy + 0.024 * dt);

      if (hasPointer) {
        var dx = f.x - px;
        var dy = f.y - py;
        var d2 = dx * dx + dy * dy;
        if (d2 < push2) {
          var d = Math.sqrt(d2) || 1;
          var force = 1 - d / PUSH_RADIUS;
          force *= force;
          /* the cursor only drags flakes sideways: it must never lift them,
             otherwise snow hovers around the pointer and gravity looks broken */
          vx += (dx / d) * force * 2.2 + pvx * 0.09 * force;
          if (pvy > 0) {
            vy += pvy * 0.05 * force;
          }
        }
        if (d2 < melt2 && speed > 6 && meltCooldown <= 0 && Math.random() < meltChance) {
          recycle(f);
          meltCooldown = 8;
          continue;
        }
      }

      if (vx > 6) {
        vx = 6;
      } else if (vx < -6) {
        vx = -6;
      }

      f.x += vx * dt;
      f.y += vy * dt;

      /* leaving through a side sends the flake back to the top through the
         stratified spawn, so density stays even instead of thinning out on one
         edge */
      if (f.x < -30 || f.x > W + 30) {
        recycle(f);
        continue;
      }
      if (f.y - f.r > H + 40) {
        recycle(f);
      }
    }
  }

  function paint(x, y, r, a) {
    var size = r * 5.2;
    ctx.globalAlpha = a;
    ctx.drawImage(sprite, x - size * 0.5, y - size * 0.5, size, size);
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);
    var i;

    ctx.globalCompositeOperation = "lighter";
    for (i = 0; i < flakes.length; i++) {
      var f = flakes[i];
      var twinkle = 0.78 + 0.22 * Math.sin(f.tw);
      paint(f.x, f.y, f.r, f.a * twinkle);
    }

    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
  }

  function tick(now) {
    raf = window.requestAnimationFrame(tick);
    var dtMs = last ? Math.min(48, now - last) : 16.7;
    last = now;
    simulate(dtMs, now);
    draw();
  }

  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    target = clamp(Math.round(W / 5), 90, 300);
    var i;
    for (i = 0; i < flakes.length; i++) {
      flakes[i].x = clamp(flakes[i].x, -20, W + 20);
    }
    while (flakes.length < target) {
      flakes.push(spawn({}, true));
    }
    if (flakes.length > target + 40) {
      flakes.length = target;
    }
  }

  var resizeTimer = 0;
  function onResize() {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(resize, 180);
  }

  function resetPointer() {
    px = -9999;
    py = -9999;
    pvx = 0;
    pvy = 0;
  }

  window.addEventListener("pointermove", function (event) {
    if (px > -9000) {
      pvx = event.clientX - px;
      pvy = event.clientY - py;
    }
    px = event.clientX;
    py = event.clientY;
  }, { passive: true });

  window.addEventListener("pointerdown", function (event) {
    px = event.clientX;
    py = event.clientY;
    pvx = 0;
    pvy = 0;
  }, { passive: true });

  window.addEventListener("pointerout", function (event) {
    if (!event.relatedTarget) {
      resetPointer();
    }
  }, { passive: true });

  window.addEventListener("blur", resetPointer);
  document.addEventListener("pointerleave", resetPointer);
  window.addEventListener("resize", onResize, { passive: true });
  window.addEventListener("orientationchange", onResize, { passive: true });

  document.addEventListener("visibilitychange", function () {
    if (document.hidden) {
      if (raf) {
        window.cancelAnimationFrame(raf);
        raf = 0;
      }
      last = 0;
    } else if (!raf) {
      last = 0;
      raf = window.requestAnimationFrame(tick);
    }
  });

  if (motion && motion.addEventListener) {
    motion.addEventListener("change", function (event) {
      if (event.matches) {
        if (raf) {
          window.cancelAnimationFrame(raf);
          raf = 0;
        }
        if (canvas.parentNode) {
          canvas.parentNode.removeChild(canvas);
        }
      }
    });
  }

  resize();
  raf = window.requestAnimationFrame(tick);
})();
