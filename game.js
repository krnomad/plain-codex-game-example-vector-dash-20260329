(() => {
  "use strict";

  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");

  const ui = {
    hud: document.getElementById("hud"),
    startScreen: document.getElementById("startScreen"),
    endScreen: document.getElementById("endScreen"),
    scoreValue: document.getElementById("scoreValue"),
    sectorValue: document.getElementById("sectorValue"),
    comboValue: document.getElementById("comboValue"),
    integrityValue: document.getElementById("integrityValue"),
    chargeValue: document.getElementById("chargeValue"),
    chargeFill: document.getElementById("chargeFill"),
    progressValue: document.getElementById("progressValue"),
    progressFill: document.getElementById("progressFill"),
    statusLine: document.getElementById("statusLine"),
    endEyebrow: document.getElementById("endEyebrow"),
    endTitle: document.getElementById("endTitle"),
    endMessage: document.getElementById("endMessage"),
    endScore: document.getElementById("endScore"),
    endCombo: document.getElementById("endCombo"),
    endGates: document.getElementById("endGates"),
    startButton: document.getElementById("startButton"),
    restartButton: document.getElementById("restartButton")
  };

  const W = canvas.width;
  const H = canvas.height;
  const HORIZON_Y = 86;
  const FLOOR_Y = 548;
  const MAX_CHARGE = 100;
  const START_CHARGE = 58;
  const START_INTEGRITY = 3;
  const WIN_DISTANCE = 14000;
  const SECTOR_DISTANCE = 1750;
  const WIN_SECTORS = Math.ceil(WIN_DISTANCE / SECTOR_DISTANCE);
  const FIXED_STEP = 1 / 60;
  const ACTIONS = ["left", "right", "up", "down", "boost"];
  const KEYMAP = {
    ArrowLeft: "left",
    KeyA: "left",
    ArrowRight: "right",
    KeyD: "right",
    ArrowUp: "up",
    KeyW: "up",
    ArrowDown: "down",
    KeyS: "down",
    Space: "boost"
  };

  const input = Object.fromEntries(ACTIONS.map((action) => [action, false]));
  let state = createState();
  let rafId = 0;
  let lastFrame = 0;
  let accumulator = 0;

  function createState() {
    const seed = Math.floor(Math.random() * 0x7fffffff) || 1;
    const rng = mulberry32(seed);
    return {
      seed,
      rng,
      screen: "start",
      elapsed: 0,
      distance: 0,
      speed: 0,
      scoreFloat: 0,
      score: 0,
      sector: 1,
      charge: START_CHARGE,
      integrity: START_INTEGRITY,
      combo: 0,
      comboTimer: 0,
      bestCombo: 0,
      gatesCleared: 0,
      shardsCollected: 0,
      nearMisses: 0,
      flash: 0,
      shake: 0,
      status: "Thread the neon lane.",
      result: null,
      player: {
        x: 0,
        y: 0.79,
        radius: 15,
        invuln: 0,
        tilt: 0
      },
      spawn: {
        gate: 1.1,
        shard: 0.85,
        mine: 1.35,
        pulse: 4.4
      },
      world: {
        gates: [],
        shards: [],
        mines: [],
        pulses: [],
        particles: [],
        texts: [],
        stars: createStars(rng)
      }
    };
  }

  function createStars(rng) {
    return Array.from({ length: 40 }, () => ({
      x: rng() * W,
      y: rng() * H,
      size: 0.5 + rng() * 2.2,
      drift: 0.25 + rng() * 0.95
    }));
  }

  function mulberry32(seed) {
    let value = seed >>> 0;
    return () => {
      value += 0x6d2b79f5;
      let t = Math.imul(value ^ (value >>> 15), 1 | value);
      t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function rand(min, max) {
    return min + (max - min) * state.rng();
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function lerp(start, end, t) {
    return start + (end - start) * t;
  }

  function laneHalfAtY(y) {
    const t = clamp((y - HORIZON_Y) / (FLOOR_Y - HORIZON_Y), 0, 1);
    return lerp(70, 320, t * t);
  }

  function projectDepth(z) {
    const t = clamp(1 - z, 0, 1.2);
    const eased = t * t;
    return {
      y: lerp(HORIZON_Y, FLOOR_Y, eased),
      laneHalf: lerp(70, 320, eased),
      scale: lerp(0.32, 1.28, eased),
      alpha: clamp(0.25 + eased * 0.95, 0, 1)
    };
  }

  function playerPoint() {
    const y = state.player.y * H;
    return {
      x: W * 0.5 + state.player.x * laneHalfAtY(y) * 0.9,
      y
    };
  }

  function setStatus(message) {
    state.status = message;
  }

  function pushText(text, x, y, color, size = 18) {
    state.world.texts.push({
      text,
      x,
      y,
      color,
      size,
      life: 0.9
    });
  }

  function burst(x, y, color, count, spread = 180, force = 110) {
    for (let index = 0; index < count; index += 1) {
      const angle = rand(-spread, spread) * (Math.PI / 180);
      const speed = force * (0.5 + state.rng());
      state.world.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: 2 + state.rng() * 4,
        color,
        life: 0.45 + state.rng() * 0.4
      });
    }
  }

  function spawnGate(centerOverride, widthOverride, z = 1.08) {
    const difficulty = currentDifficulty();
    const width = clamp(widthOverride ?? rand(0.34, 0.56) - difficulty * 0.12, 0.24, 0.58);
    const center = clamp(
      centerOverride ?? rand(-0.64 + width * 0.5, 0.64 - width * 0.5),
      -0.75,
      0.75
    );
    state.world.gates.push({
      center,
      width,
      z,
      resolved: false,
      hue: state.rng()
    });
  }

  function spawnShardCluster(centerOverride, z = 1.04, countOverride) {
    const difficulty = currentDifficulty();
    const count = countOverride ?? (difficulty > 0.8 ? 4 : 3);
    const center = clamp(centerOverride ?? rand(-0.62, 0.62), -0.8, 0.8);
    for (let index = 0; index < count; index += 1) {
      const offset = (index - (count - 1) / 2) * 0.13 + rand(-0.03, 0.03);
      state.world.shards.push({
        x: clamp(center + offset, -0.82, 0.82),
        z: z + index * 0.04,
        bob: rand(0, Math.PI * 2)
      });
    }
  }

  function spawnMine(xOverride, z = 1.05) {
    state.world.mines.push({
      x: clamp(xOverride ?? rand(-0.78, 0.78), -0.84, 0.84),
      z,
      sway: rand(0.1, 0.4),
      phase: rand(0, Math.PI * 2),
      spin: rand(0.8, 1.4),
      nearMiss: false
    });
  }

  function spawnPulse(centerOverride, widthOverride, z = 1.02) {
    const difficulty = currentDifficulty();
    const gapWidth = clamp(widthOverride ?? rand(0.28, 0.44) - difficulty * 0.06, 0.2, 0.46);
    state.world.pulses.push({
      gapCenter: clamp(centerOverride ?? rand(-0.58, 0.58), -0.7, 0.7),
      gapWidth,
      z,
      resolved: false,
      phase: rand(0, Math.PI * 2)
    });
  }

  function currentDifficulty() {
    return clamp(state.distance / WIN_DISTANCE + state.elapsed / 65, 0, 1.35);
  }

  function awardCombo(label, points, chargeDelta, x, y, color = "#69f7ff") {
    state.combo += 1;
    state.comboTimer = 2.8;
    state.bestCombo = Math.max(state.bestCombo, state.combo);
    state.scoreFloat += points + state.combo * 12;
    state.charge = clamp(state.charge + chargeDelta, 0, MAX_CHARGE);
    pushText(`${label} x${state.combo}`, x, y, color, 18 + Math.min(state.combo, 8));
  }

  function damagePlayer(reason, amount = 1, bypassInvuln = false) {
    if (state.screen !== "playing") {
      return;
    }
    if (!bypassInvuln && state.player.invuln > 0) {
      return;
    }
    state.integrity = Math.max(0, state.integrity - amount);
    state.charge = Math.max(0, state.charge - 18 * amount);
    state.player.invuln = 1.05;
    state.flash = 0.92;
    state.shake = 16;
    state.combo = 0;
    state.comboTimer = 0;
    const pilot = playerPoint();
    burst(pilot.x, pilot.y, "#ff7e6b", 24, 180, 150);
    pushText("HIT", pilot.x, pilot.y - 22, "#ff7e6b", 26);
    setStatus(reason);
    if (state.integrity <= 0) {
      finishRun(false, "Hull integrity spent. The lane folded in on you.");
    } else if (state.charge <= 0) {
      finishRun(false, "Charge exhausted. Your craft bled out before sector lock.");
    }
  }

  function finishRun(win, message) {
    state.screen = "end";
    state.result = {
      win,
      message
    };
    ui.endEyebrow.textContent = win ? "Escape Vector Locked" : "Lane Collapse";
    ui.endTitle.textContent = win ? "Run Cleared" : "Run Lost";
    ui.endMessage.textContent = message;
    ui.endScore.textContent = state.score.toLocaleString();
    ui.endCombo.textContent = `x${Math.max(1, state.bestCombo)}`;
    ui.endGates.textContent = `${state.gatesCleared}`;
    ui.endScreen.classList.remove("hidden");
    ui.startScreen.classList.add("hidden");
    setStatus(win ? "Vector stable. Run complete." : "Dash disrupted. Restart ready.");
  }

  function startRun() {
    state = createState();
    state.screen = "playing";
    for (const action of ACTIONS) {
      input[action] = false;
    }
    ui.startScreen.classList.add("hidden");
    ui.endScreen.classList.add("hidden");
    setStatus("Vector live. Find the first gate.");
    syncUi();
  }

  function restartRun() {
    startRun();
  }

  function syncUi() {
    const progress = clamp(state.distance / WIN_DISTANCE, 0, 1);
    ui.scoreValue.textContent = state.score.toLocaleString();
    ui.sectorValue.textContent = `${state.sector} / ${WIN_SECTORS}`;
    ui.comboValue.textContent = `x${Math.max(1, state.combo || 1)}`;
    ui.integrityValue.textContent = `${state.integrity}`;
    ui.chargeValue.textContent = `${Math.round(state.charge)}%`;
    ui.chargeFill.style.width = `${state.charge}%`;
    ui.progressValue.textContent = `${Math.round(progress * 100)}%`;
    ui.progressFill.style.width = `${progress * 100}%`;
    ui.statusLine.textContent = state.status;
  }

  function setAction(action, active) {
    if (action in input) {
      input[action] = active;
    }
  }

  function attachInput() {
    window.addEventListener("keydown", (event) => {
      if (event.code === "Enter" && state.screen !== "playing") {
        event.preventDefault();
        startRun();
        return;
      }
      if (event.code === "KeyR" && state.screen === "end") {
        event.preventDefault();
        restartRun();
        return;
      }
      const action = KEYMAP[event.code];
      if (action) {
        event.preventDefault();
        setAction(action, true);
      }
    });

    window.addEventListener("keyup", (event) => {
      const action = KEYMAP[event.code];
      if (action) {
        event.preventDefault();
        setAction(action, false);
      }
    });

    document.querySelectorAll("[data-action]").forEach((button) => {
      const action = button.getAttribute("data-action");
      const toggle = (active, event) => {
        event.preventDefault();
        setAction(action, active);
        button.classList.toggle("active", active);
      };
      button.addEventListener("pointerdown", (event) => {
        button.setPointerCapture(event.pointerId);
        toggle(true, event);
      });
      ["pointerup", "pointercancel", "pointerleave"].forEach((type) => {
        button.addEventListener(type, (event) => toggle(false, event));
      });
    });

    ui.startButton.addEventListener("click", startRun);
    ui.restartButton.addEventListener("click", restartRun);
  }

  function spawnAmbientTrail(dt, boosting) {
    const pilot = playerPoint();
    const amount = boosting ? 3 : 1;
    for (let index = 0; index < amount; index += 1) {
      state.world.particles.push({
        x: pilot.x - state.player.tilt * 14 + rand(-5, 5),
        y: pilot.y + 22 + rand(-4, 6),
        vx: rand(-10, 10),
        vy: boosting ? rand(70, 140) : rand(20, 60),
        size: boosting ? rand(3, 6) : rand(2, 4),
        color: boosting ? "#d8ff53" : "#69f7ff",
        life: boosting ? rand(0.2, 0.36) : rand(0.16, 0.28)
      });
    }
  }

  function updateStars(dt, pace) {
    for (const star of state.world.stars) {
      star.y += dt * (26 + pace * 30 * star.drift);
      if (star.y > H + 8) {
        star.y = -8;
        star.x = rand(0, W);
        star.size = 0.5 + state.rng() * 2.2;
      }
    }
  }

  function updateParticles(dt) {
    state.world.particles = state.world.particles.filter((particle) => {
      particle.life -= dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vx *= 0.985;
      particle.vy *= 0.985;
      return particle.life > 0;
    });

    state.world.texts = state.world.texts.filter((text) => {
      text.life -= dt;
      text.y -= 36 * dt;
      return text.life > 0;
    });
  }

  function updatePlaying(dt) {
    state.elapsed += dt;
    const difficulty = currentDifficulty();
    const moveX = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    const moveY = (input.down ? 1 : 0) - (input.up ? 1 : 0);
    const boosting = input.boost && state.charge > 2;
    const baseSpeed = 245 + difficulty * 135;
    state.speed = baseSpeed + (boosting ? 150 : 0) + state.combo * 4;
    state.distance += state.speed * dt;
    if (state.distance > 80) {
      state.scoreFloat += dt * state.speed * (0.11 + (boosting ? 0.08 : 0) + state.combo * 0.005);
    }
    state.score = Math.floor(state.scoreFloat);
    state.sector = Math.min(WIN_SECTORS, Math.floor(state.distance / SECTOR_DISTANCE) + 1);
    state.charge = clamp(
      state.charge - dt * (0.42 + (boosting ? 8.6 : 0)),
      0,
      MAX_CHARGE
    );
    if (state.charge <= 0) {
      finishRun(false, "Charge exhausted. Your craft bled out before sector lock.");
      return;
    }

    if (state.combo > 0) {
      state.comboTimer = Math.max(0, state.comboTimer - dt);
      if (state.comboTimer === 0) {
        state.combo = 0;
        setStatus("Combo cooled. Rebuild the line.");
      }
    }

    state.player.x = clamp(state.player.x + moveX * dt * (1.75 + (boosting ? 0.2 : 0)), -0.96, 0.96);
    state.player.y = clamp(state.player.y + moveY * dt * 0.44, 0.7, 0.87);
    state.player.tilt = lerp(state.player.tilt, moveX * 0.45 + (boosting ? 0.08 : 0), 0.18);
    state.player.invuln = Math.max(0, state.player.invuln - dt);
    state.flash = Math.max(0, state.flash - dt * 1.7);
    state.shake = Math.max(0, state.shake - dt * 24);

    state.spawn.gate -= dt;
    state.spawn.shard -= dt;
    state.spawn.mine -= dt;
    state.spawn.pulse -= dt;

    if (state.spawn.gate <= 0) {
      const center = rand(-0.58, 0.58);
      spawnGate(center);
      if (state.rng() > 0.28) {
        spawnShardCluster(center, 1.12, difficulty > 0.7 ? 4 : 3);
      }
      state.spawn.gate = rand(1.45, 2.1) - difficulty * 0.28;
    }

    if (state.spawn.shard <= 0) {
      spawnShardCluster();
      state.spawn.shard = rand(1.0, 1.6) - difficulty * 0.16;
    }

    if (state.spawn.mine <= 0) {
      const count = state.rng() > 0.68 ? 2 : 1;
      for (let index = 0; index < count; index += 1) {
        spawnMine();
      }
      state.spawn.mine = rand(1.0, 1.6) - difficulty * 0.18;
    }

    if (state.spawn.pulse <= 0) {
      spawnPulse();
      state.spawn.pulse = rand(4.1, 5.6) - difficulty * 0.62;
    }

    const flow = dt * (0.2 + state.speed * 0.00155);
    const pilot = playerPoint();

    for (const gate of state.world.gates) {
      gate.z -= flow;
      const projection = projectDepth(gate.z);
      if (!gate.resolved && projection.y >= pilot.y - 6) {
        gate.resolved = true;
        const margin = Math.max(0.08, gate.width * 0.5 - 0.08);
        if (Math.abs(state.player.x - gate.center) <= margin) {
          state.gatesCleared += 1;
          awardCombo(
            "Gate",
            120,
            8,
            W * 0.5 + gate.center * projection.laneHalf,
            pilot.y - 46,
            "#69f7ff"
          );
          burst(W * 0.5 + gate.center * projection.laneHalf, pilot.y - 10, "#69f7ff", 12, 200, 120);
          setStatus(state.combo >= 4 ? "Vector locked. Keep the streak alive." : "Clean gate split.");
        } else {
          damagePlayer("You clipped a gate strut.");
        }
      }
    }
    state.world.gates = state.world.gates.filter((gate) => gate.z > -0.16);

    state.world.shards = state.world.shards.filter((shard) => {
      shard.z -= flow * 1.02;
      const projection = projectDepth(shard.z);
      const x = W * 0.5 + shard.x * projection.laneHalf;
      const y = projection.y + Math.sin(state.elapsed * 5 + shard.bob) * 8 * projection.scale;
      const distance = Math.hypot(pilot.x - x, pilot.y - y);
      if (distance < 18 + projection.scale * 18) {
        state.shardsCollected += 1;
        state.scoreFloat += 55;
        state.score = Math.floor(state.scoreFloat);
        state.charge = clamp(state.charge + 20, 0, MAX_CHARGE);
        awardCombo("Charge", 0, 0, x, y - 10, "#d8ff53");
        burst(x, y, "#d8ff53", 16, 220, 130);
        setStatus("Charge shard secured.");
        return false;
      }
      return shard.z > -0.12;
    });

    state.world.mines = state.world.mines.filter((mine) => {
      mine.z -= flow * 0.92;
      const projection = projectDepth(mine.z);
      const sway = Math.sin(state.elapsed * (1.5 + mine.spin) + mine.phase) * projection.laneHalf * mine.sway * 0.12;
      const x = W * 0.5 + mine.x * projection.laneHalf + sway;
      const y = projection.y;
      const distance = Math.hypot(pilot.x - x, pilot.y - y);
      const hitRadius = 18 + projection.scale * 18;
      if (distance < hitRadius) {
        damagePlayer("Mine impact rattled the hull.");
        return false;
      }
      if (!mine.nearMiss && projection.y > pilot.y - 40 && projection.y < pilot.y + 30 && distance < hitRadius + 28) {
        mine.nearMiss = true;
        state.nearMisses += 1;
        awardCombo("Near Miss", 45, 5, x, y - 12, "#ffc25d");
        setStatus("Near miss. That was too close.");
      }
      return mine.z > -0.12;
    });

    for (const pulse of state.world.pulses) {
      pulse.z -= flow * 0.84;
      const projection = projectDepth(pulse.z);
      if (!pulse.resolved && projection.y >= pilot.y - 4) {
        pulse.resolved = true;
        const safeHalf = Math.max(0.08, pulse.gapWidth * 0.5 - 0.05);
        if (Math.abs(state.player.x - pulse.gapCenter) <= safeHalf) {
          awardCombo("Pulse", 95, 6, pilot.x, pilot.y - 34, "#ffb36c");
          setStatus("Barrier pulse split.");
        } else {
          damagePlayer("A barrier pulse clipped the fuselage.");
        }
      }
    }
    state.world.pulses = state.world.pulses.filter((pulse) => pulse.z > -0.18);

    spawnAmbientTrail(dt, boosting);
    updateParticles(dt);
    updateStars(dt, state.speed * 0.08);

    if (state.distance >= WIN_DISTANCE) {
      finishRun(
        true,
        `Sector ${WIN_SECTORS} snapped into alignment. You outran the collapse with ${state.score.toLocaleString()} points.`
      );
    }
  }

  function updateIdle(dt) {
    state.elapsed += dt * 0.35;
    state.flash = Math.max(0, state.flash - dt * 1.5);
    updateStars(dt, 28);
    updateParticles(dt);
  }

  function drawBackground() {
    const gradient = ctx.createLinearGradient(0, 0, 0, H);
    gradient.addColorStop(0, "#081522");
    gradient.addColorStop(0.55, "#040b14");
    gradient.addColorStop(1, "#02050a");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, W, H);

    for (const star of state.world.stars) {
      ctx.fillStyle = "rgba(180, 234, 255, 0.9)";
      ctx.fillRect(star.x, star.y, star.size, star.size * 1.8);
    }

    const laneGlow = ctx.createLinearGradient(0, HORIZON_Y, 0, H);
    laneGlow.addColorStop(0, "rgba(60, 220, 255, 0.08)");
    laneGlow.addColorStop(1, "rgba(60, 220, 255, 0.22)");
    ctx.fillStyle = laneGlow;
    ctx.beginPath();
    ctx.moveTo(W * 0.5 - 88, HORIZON_Y);
    ctx.lineTo(W * 0.5 + 88, HORIZON_Y);
    ctx.lineTo(W * 0.5 + 330, FLOOR_Y);
    ctx.lineTo(W * 0.5 - 330, FLOOR_Y);
    ctx.closePath();
    ctx.fill();

    ctx.lineWidth = 2;
    ctx.strokeStyle = "rgba(105, 247, 255, 0.6)";
    ctx.beginPath();
    ctx.moveTo(W * 0.5 - 88, HORIZON_Y);
    ctx.lineTo(W * 0.5 - 330, FLOOR_Y);
    ctx.moveTo(W * 0.5 + 88, HORIZON_Y);
    ctx.lineTo(W * 0.5 + 330, FLOOR_Y);
    ctx.stroke();

    ctx.strokeStyle = "rgba(216, 255, 83, 0.12)";
    for (let line = 0; line < 8; line += 1) {
      const t = (line + (state.elapsed * 1.2) % 1) / 8;
      const y = lerp(HORIZON_Y + 26, FLOOR_Y, t * t);
      const width = laneHalfAtY(y);
      ctx.beginPath();
      ctx.moveTo(W * 0.5 - width, y);
      ctx.lineTo(W * 0.5 + width, y);
      ctx.stroke();
    }

    ctx.strokeStyle = "rgba(255, 194, 93, 0.22)";
    for (let line = -2; line <= 2; line += 1) {
      ctx.beginPath();
      ctx.moveTo(W * 0.5 + line * 36, HORIZON_Y + 10);
      ctx.lineTo(W * 0.5 + line * 140, FLOOR_Y);
      ctx.stroke();
    }
  }

  function drawGate(gate) {
    const projection = projectDepth(gate.z);
    const x = W * 0.5 + gate.center * projection.laneHalf;
    const y = projection.y;
    const gateHalf = projection.laneHalf * gate.width * 0.5;
    const frameHeight = 26 + projection.scale * 54;
    const hue = gate.hue > 0.5 ? "#69f7ff" : "#ff8f69";
    ctx.strokeStyle = hue;
    ctx.lineWidth = 3 + projection.scale * 1.5;
    ctx.shadowColor = hue;
    ctx.shadowBlur = 18;
    ctx.beginPath();
    ctx.moveTo(x - gateHalf - 30, y + frameHeight);
    ctx.lineTo(x - gateHalf, y - frameHeight);
    ctx.lineTo(x - gateHalf + 14, y - frameHeight);
    ctx.lineTo(x - gateHalf - 16, y + frameHeight);
    ctx.moveTo(x + gateHalf + 30, y + frameHeight);
    ctx.lineTo(x + gateHalf, y - frameHeight);
    ctx.lineTo(x + gateHalf - 14, y - frameHeight);
    ctx.lineTo(x + gateHalf + 16, y + frameHeight);
    ctx.moveTo(x - gateHalf, y - frameHeight);
    ctx.lineTo(x + gateHalf, y - frameHeight);
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  function drawShard(shard) {
    const projection = projectDepth(shard.z);
    const x = W * 0.5 + shard.x * projection.laneHalf;
    const y = projection.y + Math.sin(state.elapsed * 5 + shard.bob) * 8 * projection.scale;
    const size = 7 + projection.scale * 8;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(state.elapsed * 2.8 + shard.bob);
    ctx.fillStyle = "#d8ff53";
    ctx.shadowColor = "#d8ff53";
    ctx.shadowBlur = 22;
    ctx.beginPath();
    ctx.moveTo(0, -size);
    ctx.lineTo(size * 0.72, 0);
    ctx.lineTo(0, size);
    ctx.lineTo(-size * 0.72, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.shadowBlur = 0;
  }

  function drawMine(mine) {
    const projection = projectDepth(mine.z);
    const sway = Math.sin(state.elapsed * (1.5 + mine.spin) + mine.phase) * projection.laneHalf * mine.sway * 0.12;
    const x = W * 0.5 + mine.x * projection.laneHalf + sway;
    const y = projection.y;
    const radius = 9 + projection.scale * 13;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(state.elapsed * 1.9 + mine.phase);
    ctx.strokeStyle = "#ff7e6b";
    ctx.fillStyle = "rgba(255, 126, 107, 0.18)";
    ctx.lineWidth = 2;
    ctx.shadowColor = "#ff7e6b";
    ctx.shadowBlur = 20;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    for (let index = 0; index < 6; index += 1) {
      const angle = (Math.PI * 2 * index) / 6;
      ctx.beginPath();
      ctx.moveTo(Math.cos(angle) * (radius - 3), Math.sin(angle) * (radius - 3));
      ctx.lineTo(Math.cos(angle) * (radius + 8), Math.sin(angle) * (radius + 8));
      ctx.stroke();
    }
    ctx.restore();
    ctx.shadowBlur = 0;
  }

  function drawPulse(pulse) {
    const projection = projectDepth(pulse.z);
    const y = projection.y;
    const laneHalf = projection.laneHalf;
    const gapHalf = laneHalf * pulse.gapWidth * 0.5;
    const centerX = W * 0.5 + pulse.gapCenter * laneHalf;
    const wobble = Math.sin(state.elapsed * 7 + pulse.phase) * 4;
    ctx.strokeStyle = "rgba(255, 194, 93, 0.92)";
    ctx.lineWidth = 5 + projection.scale * 3;
    ctx.shadowColor = "#ffc25d";
    ctx.shadowBlur = 18;
    ctx.beginPath();
    ctx.moveTo(W * 0.5 - laneHalf, y + wobble);
    ctx.lineTo(centerX - gapHalf, y - wobble);
    ctx.moveTo(centerX + gapHalf, y + wobble);
    ctx.lineTo(W * 0.5 + laneHalf, y - wobble);
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  function drawParticles() {
    for (const particle of state.world.particles) {
      ctx.fillStyle = particle.color;
      ctx.globalAlpha = clamp(particle.life * 2, 0, 1);
      ctx.fillRect(particle.x, particle.y, particle.size, particle.size);
    }
    ctx.globalAlpha = 1;

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const text of state.world.texts) {
      ctx.globalAlpha = clamp(text.life * 1.3, 0, 1);
      ctx.fillStyle = text.color;
      ctx.font = `900 ${text.size}px Arial Black`;
      ctx.fillText(text.text, text.x, text.y);
    }
    ctx.globalAlpha = 1;
  }

  function drawPlayer() {
    const pilot = playerPoint();
    const invulnPulse = state.player.invuln > 0 ? 0.4 + Math.sin(state.elapsed * 28) * 0.2 : 0;
    ctx.save();
    ctx.translate(pilot.x, pilot.y);
    ctx.rotate(state.player.tilt * 0.4);

    ctx.fillStyle = `rgba(216, 255, 83, ${0.18 + invulnPulse})`;
    ctx.beginPath();
    ctx.moveTo(0, 36);
    ctx.lineTo(-20, 12);
    ctx.lineTo(-7, 18);
    ctx.lineTo(0, -30);
    ctx.lineTo(7, 18);
    ctx.lineTo(20, 12);
    ctx.closePath();
    ctx.fill();

    ctx.shadowColor = "#69f7ff";
    ctx.shadowBlur = 20;
    ctx.fillStyle = "#69f7ff";
    ctx.beginPath();
    ctx.moveTo(0, -26);
    ctx.lineTo(13, 14);
    ctx.lineTo(0, 8);
    ctx.lineTo(-13, 14);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.moveTo(0, -18);
    ctx.lineTo(4, -4);
    ctx.lineTo(0, 4);
    ctx.lineTo(-4, -4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.shadowBlur = 0;
  }

  function render() {
    ctx.save();
    const shakeX = state.shake ? rand(-state.shake, state.shake) : 0;
    const shakeY = state.shake ? rand(-state.shake * 0.5, state.shake * 0.5) : 0;
    ctx.translate(shakeX, shakeY);

    drawBackground();

    const drawables = [
      ...state.world.gates.map((entity) => ({ kind: "gate", z: entity.z, entity })),
      ...state.world.shards.map((entity) => ({ kind: "shard", z: entity.z, entity })),
      ...state.world.mines.map((entity) => ({ kind: "mine", z: entity.z, entity })),
      ...state.world.pulses.map((entity) => ({ kind: "pulse", z: entity.z, entity }))
    ].sort((a, b) => b.z - a.z);

    for (const item of drawables) {
      if (item.kind === "gate") drawGate(item.entity);
      if (item.kind === "shard") drawShard(item.entity);
      if (item.kind === "mine") drawMine(item.entity);
      if (item.kind === "pulse") drawPulse(item.entity);
    }

    drawParticles();
    drawPlayer();

    if (state.flash > 0) {
      ctx.fillStyle = `rgba(255, 126, 107, ${state.flash * 0.3})`;
      ctx.fillRect(0, 0, W, H);
    }

    ctx.restore();
  }

  function frame(now) {
    if (!lastFrame) {
      lastFrame = now;
    }
    const delta = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;
    accumulator += delta;

    while (accumulator >= FIXED_STEP) {
      if (state.screen === "playing") {
        updatePlaying(FIXED_STEP);
      } else {
        updateIdle(FIXED_STEP);
      }
      accumulator -= FIXED_STEP;
    }

    syncUi();
    render();
    rafId = window.requestAnimationFrame(frame);
  }

  function step(frames = 1) {
    const count = Math.max(1, Math.floor(frames));
    for (let index = 0; index < count; index += 1) {
      if (state.screen === "playing") {
        updatePlaying(FIXED_STEP);
      } else {
        updateIdle(FIXED_STEP);
      }
    }
    syncUi();
    render();
  }

  function snapshot() {
    return {
      screen: state.screen,
      score: state.score,
      charge: Math.round(state.charge),
      integrity: state.integrity,
      combo: state.combo,
      sector: state.sector,
      distance: Math.round(state.distance),
      shards: state.shardsCollected,
      gates: state.gatesCleared,
      playerX: Number(state.player.x.toFixed(3)),
      result: state.result
    };
  }

  window.__vectorDash = {
    start: startRun,
    restart: restartRun,
    step,
    snapshot,
    setCharge(value) {
      state.charge = clamp(value, 0, MAX_CHARGE);
      syncUi();
    },
    setIntegrity(value) {
      state.integrity = clamp(value, 0, START_INTEGRITY);
      syncUi();
    },
    forceDamage(count = 1) {
      for (let index = 0; index < count; index += 1) {
        damagePlayer("Forced test damage.", 1, true);
      }
      syncUi();
    },
    injectShardAtPlayer() {
      state.world.shards.push({
        x: state.player.x,
        z: 0.1,
        bob: 0
      });
    },
    injectMineAtPlayer() {
      state.world.mines.push({
        x: state.player.x,
        z: 0.1,
        sway: 0,
        phase: 0,
        spin: 0,
        nearMiss: false
      });
    },
    injectGateAtPlayer(aligned = true) {
      spawnGate(aligned ? state.player.x : clamp(state.player.x + 0.5, -0.75, 0.75), 0.34, 0.12);
    },
    injectPulseAtPlayer(safe = true) {
      spawnPulse(safe ? state.player.x : clamp(state.player.x + 0.45, -0.7, 0.7), 0.26, 0.11);
    }
  };

  attachInput();
  syncUi();
  render();
  rafId = window.requestAnimationFrame(frame);

  window.addEventListener("beforeunload", () => {
    if (rafId) {
      window.cancelAnimationFrame(rafId);
    }
  });
})();
