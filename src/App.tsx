import { FaceLandmarker, FilesetResolver } from "@mediapipe/tasks-vision";
import React, { useEffect, useRef, useState } from 'react';
import './App.css';

const CHAR_SIZE = 80;
const ENEMY_SIZE = 50;
const PROJ_SIZE = 30;

export default function App() {
  const [permission, setPermission] = useState<boolean | null>(null);
  const [score, setScore] = useState(0);
  const scoreRef = useRef(0);
  const [isGameOver, setIsGameOver] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [hasStarted, setHasStarted] = useState(false);

  const [soundEnabled, setSoundEnabled] = useState(true);
  const [soundVolume, setSoundVolume] = useState(1.0);
  const soundEnabledRef = useRef(true);
  const soundVolumeRef = useRef(1.0);

  const videoRef = useRef<HTMLVideoElement>(null);

  // Use a pre-loaded Audio object to prevent playback delay
  const audioPool = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
    soundVolumeRef.current = soundVolume;
    // Preload audio and keep it in cache
    if (!audioPool.current) {
      audioPool.current = new Audio('/assets/sounds/shoot.wav');
      audioPool.current.load();
    }
  }, [soundEnabled, soundVolume]);

  const playShootSound = () => {
    if (soundEnabledRef.current && audioPool.current) {
      // Clone the node so multiple rapid shots can play overlapping sounds without cutting each other off
      const audioClone = audioPool.current.cloneNode() as HTMLAudioElement;
      audioClone.volume = soundVolumeRef.current;
      audioClone.play().catch(e => console.error("Audio play failed:", e));
    }
  };

  const [isScoreSubmitted, setIsScoreSubmitted] = useState(false);
  const [initials, setInitials] = useState('');
  const [leaderboard, setLeaderboard] = useState<{ name: string, score: number }[]>([]);

  useEffect(() => {
    const data = localStorage.getItem('LEADERBOARD');
    let parsed = data ? JSON.parse(data) : null;

    if (parsed && parsed.length > 0 && parsed[0].score > 1000) {
      parsed = null;
    }

    if (parsed) {
      setLeaderboard(parsed);
    } else {
      const defaultBoard = [
        { score: 900, name: 'NO ' },
        { score: 700, name: 'JMP' },
        { score: 500, name: 'AAA' },
        { score: 300, name: 'BBB' },
        { score: 100, name: 'CCC' },
      ];
      setLeaderboard(defaultBoard);
      localStorage.setItem('LEADERBOARD', JSON.stringify(defaultBoard));
    }
  }, []);

  useEffect(() => {
    if (isGameOver) {
      setInitials('');
      setIsScoreSubmitted(false);
    }
  }, [isGameOver]);

  let displayData = [...leaderboard];
  let activeRankIndex = -1;

  if (isGameOver && !isScoreSubmitted) {
    let rank = displayData.findIndex(e => Number(scoreRef.current) > Number(e.score));
    if (rank === -1 && displayData.length < 5) rank = displayData.length;

    if (rank !== -1 && rank < 5) {
      activeRankIndex = rank;
      displayData.splice(rank, 0, { name: initials, score: Number(scoreRef.current) });
      displayData = displayData.slice(0, 5);
    }
  } else {
    displayData = displayData.slice(0, 5);
  }

  const handleInitialsChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value.replace(/[^a-zA-Z]/g, '').toUpperCase();
    setInitials(val);
    if (val.length === 3) {
      const newList = [...leaderboard];
      let r = newList.findIndex(ev => Number(scoreRef.current) > Number(ev.score));
      if (r === -1 && newList.length < 5) r = newList.length;

      if (r !== -1 && r < 5) {
        newList.splice(r, 0, { name: val, score: Number(scoreRef.current) });
      }

      const finalTop5 = newList.slice(0, 5).sort((a, b) => Number(b.score) - Number(a.score));
      setLeaderboard(finalTop5);
      setIsScoreSubmitted(true);
      localStorage.setItem('LEADERBOARD', JSON.stringify(finalTop5));
    }
  };

  // Character X must be based on the game container width (max 500px, centered),
  // NOT the full browser window. Otherwise on wide PC screens the character starts
  // outside the container (overflow:hidden) and stays invisible until face-tracking
  // repositions it. Center = containerWidth/2 - CHAR_SIZE/2.
  const getInitialCharX = () => Math.min(window.innerWidth, 500) / 2 - CHAR_SIZE / 2;
  const charX = useRef(getInitialCharX());
  const [charDisplayX, setCharDisplayX] = useState(getInitialCharX());

  const projectilesRef = useRef<{ id: string, x: number, y: number, isPiercing?: boolean }[]>([]);
  const enemiesRef = useRef<{ id: string, x: number, y: number, type: 'enemy' | 'enemy_blue' | 'enemy_green' | 'obstacle' | 'obstacle_lg' | 'obstacle_sm' | 'yellow_germ', hp: number, sizeMult: number, speedMult: number }[]>([]);
  const itemsRef = useRef<{ id: string, x: number, y: number, type: number }[]>([]);
  const bombWavesRef = useRef<{ id: string, y: number }[]>([]);

  const [hasShield, setHasShield] = useState(false);
  const hasShieldRef = useRef(false);
  const activeEffectsRef = useRef({
    machineGunEnd: 0,
    shrinkEnd: 0,
    piercingEnd: 0
  });

  const [_ticks, setTicks] = useState(0);

  // Keep the character centered within the actual game container (not the window).
  // Runs once the game container is mounted (permission granted) and on resize,
  // so the character is visible even before/without face-tracking on desktop.
  useEffect(() => {
    if (!permission) return;
    const recenter = () => {
      const container = document.querySelector('.container') as HTMLElement | null;
      const cw = container ? container.clientWidth : Math.min(window.innerWidth, 500);
      const x = cw / 2 - CHAR_SIZE / 2;
      charX.current = x;
      setCharDisplayX(x);
    };
    recenter();
    window.addEventListener('resize', recenter);
    return () => window.removeEventListener('resize', recenter);
  }, [permission]);

  // Mediapipe WebCam Setup
  useEffect(() => {
    let faceLandmarker: FaceLandmarker;
    let lastVideoTime = -1;
    let smoothedX = 0.5;
    let baselineX = 0.5; // Dynamically tracks resting "center" of the user's head
    let animationFrameId: number;
    let running = true;

    async function setupCam() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } });
        setPermission(true);

        // Ensure video element receives the stream even if it hasn't mounted yet in this tick
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        } else {
          const checkVideoMount = setInterval(() => {
            if (videoRef.current) {
              videoRef.current.srcObject = stream;
              clearInterval(checkVideoMount);
            }
          }, 50);
        }

        const filesetResolver = await FilesetResolver.forVisionTasks(
          "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.3/wasm"
        );
        faceLandmarker = await FaceLandmarker.createFromOptions(filesetResolver, {
          baseOptions: {
            modelAssetPath: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
            delegate: "GPU"
          },
          outputFaceBlendshapes: false,
          runningMode: "VIDEO",
          numFaces: 1
        });

        const predictWebcam = () => {
          if (!running) return;
          if (videoRef.current && videoRef.current.readyState >= 2 && faceLandmarker) {
            let startTimeMs = performance.now();
            if (lastVideoTime !== videoRef.current.currentTime) {
              lastVideoTime = videoRef.current.currentTime;
              const results = faceLandmarker.detectForVideo(videoRef.current, startTimeMs);
              if (results.faceLandmarks && results.faceLandmarks.length > 0) {
                const landmarks = results.faceLandmarks[0];
                const nose = landmarks[1];
                let currentX = 1 - nose.x; // Inverted like mirror
                smoothedX = smoothedX * 0.7 + currentX * 0.3;

                // Get fresh now for shrinking check since it can be outdated in closure
                const isShrink = activeEffectsRef.current.shrinkEnd > Date.now();
                const currentCharSize = isShrink ? CHAR_SIZE * 0.5 : CHAR_SIZE;

                // Dynamically adjust baseline very slowly so resting position becomes true "center"
                baselineX = baselineX * 0.995 + currentX * 0.005;

                // Fire move logic (amplified delta from baseline)
                let deltaX = (smoothedX - baselineX) * 6.0; // Max sensitivity (정말 살짝만 움직여도 끝까지 가도록 최대치 증폭)
                let bounded = 0.5 + deltaX;

                const container = document.querySelector('.container') as HTMLElement;
                const cw = container ? container.clientWidth : window.innerWidth;

                // Subtract half of the char size so the player is drawn at the true center
                let mappedX = (bounded * cw) - (currentCharSize / 2);

                if (mappedX < 0) mappedX = 0;
                if (mappedX > cw - currentCharSize) mappedX = cw - currentCharSize;

                charX.current = mappedX;
                setCharDisplayX(mappedX);
              }
            }
          }
          animationFrameId = requestAnimationFrame(predictWebcam);
        };

        // Start loop immediately (it will wait for readyState >= 2 inside)
        predictWebcam();
      } catch (err) {
        console.error(err);
        setPermission(false);
      }
    }

    setupCam();

    return () => {
      running = false;
      if (animationFrameId) cancelAnimationFrame(animationFrameId);
    };
  }, []);

  // Frame-based game loop
  useEffect(() => {
    if (!permission || !hasStarted || isGameOver || isPaused || isSettingsOpen) return;

    let frameId: number;
    let lastTime = Date.now();
    let enemySpawnTimer = 0;

    const loop = () => {
      const now = Date.now();
      const delta = Math.min(now - lastTime, 50); // cap delta to avoid big jumps
      lastTime = now;

      const container = document.querySelector('.container') as HTMLElement;
      const SCREEN_WIDTH = container ? container.clientWidth : window.innerWidth;
      const SCREEN_HEIGHT = container ? container.clientHeight : window.innerHeight;

      let currentSpawnInterval = 600;
      let currentEnemySpeed = 0.22;
      let obstacleThreshold = 0.7;
      let yellowGermThreshold = 0.9;

      const currentScore = scoreRef.current;
      if (currentScore >= 10000) {
        currentSpawnInterval = 200;
        currentEnemySpeed = 0.50;
        obstacleThreshold = 0.5;
        yellowGermThreshold = 0.95;
      } else if (currentScore >= 7000) {
        currentSpawnInterval = 250;
        currentEnemySpeed = 0.45;
        obstacleThreshold = 0.55;
        yellowGermThreshold = 0.94;
      } else if (currentScore >= 5000) {
        currentSpawnInterval = 300;
        currentEnemySpeed = 0.40;
        obstacleThreshold = 0.6;
        yellowGermThreshold = 0.93;
      } else if (currentScore >= 3000) {
        currentSpawnInterval = 380;
        currentEnemySpeed = 0.35;
        obstacleThreshold = 0.65;
        yellowGermThreshold = 0.92;
      } else if (currentScore >= 2000) {
        currentSpawnInterval = 450;
        currentEnemySpeed = 0.30;
      } else if (currentScore >= 1000) {
        currentSpawnInterval = 500;
        currentEnemySpeed = 0.27;
      } else if (currentScore >= 500) {
        currentSpawnInterval = 550;
        currentEnemySpeed = 0.24;
      }

      projectilesRef.current.forEach(p => p.y -= (delta * 0.8));
      projectilesRef.current = projectilesRef.current.filter(p => p.y > -50);

      enemiesRef.current.forEach(e => e.y += (delta * currentEnemySpeed * e.speedMult));
      itemsRef.current.forEach(i => i.y += (delta * 0.3));

      // Auto-fire Machine Gun (every ~100ms)
      if (activeEffectsRef.current.machineGunEnd > now) {
        // use tick trick for fast firing
        if (Date.now() % 100 < 20) {
          const curProjSize = activeEffectsRef.current.piercingEnd > now ? PROJ_SIZE * 3 : PROJ_SIZE;
          const currentCharSize = activeEffectsRef.current.shrinkEnd > now ? CHAR_SIZE * 0.5 : CHAR_SIZE;
          projectilesRef.current.push({
            id: Math.random().toString(),
            x: charX.current + (currentCharSize / 2) - (curProjSize / 2),
            y: SCREEN_HEIGHT - 180 - curProjSize,
            isPiercing: activeEffectsRef.current.piercingEnd > now
          });
          playShootSound();
        }
      }

      enemySpawnTimer += delta;
      if (enemySpawnTimer > currentSpawnInterval) {
        enemySpawnTimer = 0;
        const isObstacle = Math.random() > obstacleThreshold;

        let type = 'enemy';
        let sizeMult = 1;
        let hp = 1;
        let speedMult = 1;

        if (isObstacle) {
          const obsRand = Math.random();
          if (obsRand > 0.6) {
            type = 'obstacle_lg';
            sizeMult = 1.6;
            speedMult = 0.6;
          } else if (obsRand > 0.3) {
            type = 'obstacle_sm';
            sizeMult = 0.7;
            speedMult = 1.4;
          } else {
            type = 'obstacle';
            sizeMult = 1.1;
            speedMult = 0.95;
          }
        } else {
          const rand = Math.random();
          if (rand > yellowGermThreshold) {
            type = 'yellow_germ';
            sizeMult = 2.0;
            hp = 3;
            speedMult = 1.6;
          } else {
            const colorRand = Math.random();
            if (colorRand > 0.66) {
              type = 'enemy_blue';
              speedMult = 1.25;
            } else if (colorRand > 0.33) {
              type = 'enemy_green';
              speedMult = 0.85;
            } else {
              type = 'enemy';
              speedMult = 1.0;
            }

            if (rand > 0.75) {
              sizeMult = 2.0;
              hp = 2;
              speedMult *= 0.6;
            }
          }
        }

        enemiesRef.current.push({
          id: Math.random().toString(),
          x: Math.random() * (SCREEN_WIDTH - (ENEMY_SIZE * sizeMult)),
          y: -(ENEMY_SIZE * sizeMult),
          type: type as any,
          hp: hp,
          sizeMult: sizeMult,
          speedMult: speedMult,
        });
      }

      // Collisions: Projectile <-> Enemy/Obstacle
      for (let i = projectilesRef.current.length - 1; i >= 0; i--) {
        const p = projectilesRef.current[i];
        const curProjSize = p.isPiercing ? PROJ_SIZE * 3 : PROJ_SIZE;

        for (let j = enemiesRef.current.length - 1; j >= 0; j--) {
          const e = enemiesRef.current[j];
          const curSize = ENEMY_SIZE * e.sizeMult;
          if (
            p.x < e.x + curSize &&
            p.x + curProjSize > e.x &&
            p.y < e.y + curSize &&
            p.y + curProjSize > e.y
          ) {
            if (['enemy', 'enemy_blue', 'enemy_green', 'yellow_germ'].includes(e.type)) {
              e.hp -= 1;
              if (!p.isPiercing) {
                projectilesRef.current.splice(i, 1);
              }
              if (e.hp <= 0) {
                if (e.type === 'yellow_germ') {
                  itemsRef.current.push({
                    id: Math.random().toString(),
                    x: e.x + (curSize / 2) - 15,
                    y: e.y + (curSize / 2) - 15,
                    type: Math.floor(Math.random() * 5) + 1
                  });
                  scoreRef.current += 50;
                  setScore(scoreRef.current);
                } else {
                  scoreRef.current += (e.sizeMult > 1 ? 30 : 10);
                  setScore(scoreRef.current);
                }
                enemiesRef.current.splice(j, 1);
              }
            } else {
              if (!p.isPiercing) {
                projectilesRef.current.splice(i, 1);
              }
            }
            break;
          }
        }
      }

      // Collisions: Player <-> Enemy
      const pMarginX = 25;
      const pMarginY = 10;
      const eMargin = 12;

      const currentCharSize = activeEffectsRef.current.shrinkEnd > now ? CHAR_SIZE * 0.5 : CHAR_SIZE;

      for (let j = enemiesRef.current.length - 1; j >= 0; j--) {
        let e = enemiesRef.current[j];
        const curSize = ENEMY_SIZE * e.sizeMult;
        const curEMargin = eMargin * e.sizeMult;

        if (
          charX.current + pMarginX < e.x + curSize - curEMargin &&
          charX.current + currentCharSize - pMarginX > e.x + curEMargin &&
          (SCREEN_HEIGHT - 180) + pMarginY < e.y + curSize - curEMargin &&
          (SCREEN_HEIGHT - 180) + currentCharSize - pMarginY > e.y + curEMargin
        ) {
          if (hasShieldRef.current) {
            hasShieldRef.current = false;
            setHasShield(false);
            enemiesRef.current.splice(j, 1);
          } else {
            setIsGameOver(true);
          }
          break;
        }
      }

      // Collisions: Player <-> Item
      for (let i = itemsRef.current.length - 1; i >= 0; i--) {
        let item = itemsRef.current[i];
        const itemSize = 30;

        if (
          charX.current < item.x + itemSize &&
          charX.current + currentCharSize > item.x &&
          (SCREEN_HEIGHT - 180) < item.y + itemSize &&
          (SCREEN_HEIGHT - 180) + currentCharSize > item.y
        ) {
          const type = item.type;
          itemsRef.current.splice(i, 1);

          if (type === 1) {
            hasShieldRef.current = true;
            setHasShield(true);
          }
          else if (type === 2) activeEffectsRef.current.machineGunEnd = now + 6000;
          else if (type === 3) activeEffectsRef.current.shrinkEnd = now + 8000;
          else if (type === 4) {
            bombWavesRef.current.push({
              id: Math.random().toString(),
              y: SCREEN_HEIGHT - 180 + (CHAR_SIZE / 2),
            });
          }
          else if (type === 5) activeEffectsRef.current.piercingEnd = now + 6000;
        }
      }

      // Process Bomb Waves
      for (let w = bombWavesRef.current.length - 1; w >= 0; w--) {
        const wave = bombWavesRef.current[w];
        wave.y -= (delta * 1.5);

        for (let j = enemiesRef.current.length - 1; j >= 0; j--) {
          const e = enemiesRef.current[j];
          if (e.y + (ENEMY_SIZE * e.sizeMult) > wave.y) {
            scoreRef.current += 10;
            setScore(scoreRef.current);
            enemiesRef.current.splice(j, 1);
          }
        }

        for (let j = projectilesRef.current.length - 1; j >= 0; j--) {
          const p = projectilesRef.current[j];
          if (p.y > wave.y) projectilesRef.current.splice(j, 1);
        }

        if (wave.y < -300) {
          bombWavesRef.current.splice(w, 1);
        }
      }

      enemiesRef.current = enemiesRef.current.filter(e => e.y < SCREEN_HEIGHT + 50);
      itemsRef.current = itemsRef.current.filter(e => e.y < SCREEN_HEIGHT + 50);

      setTicks(t => t + 1);
      frameId = requestAnimationFrame(loop);
    };

    frameId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frameId);
  }, [permission, hasStarted, isGameOver, isPaused, isSettingsOpen]);

  const handleTap = () => {
    if (!hasStarted || isGameOver || isPaused || isSettingsOpen) return;

    const now = Date.now();
    const isPiercing = activeEffectsRef.current.piercingEnd > now;
    const isShrunken = activeEffectsRef.current.shrinkEnd > now;

    const curProjSize = isPiercing ? PROJ_SIZE * 3 : PROJ_SIZE;
    const currentCharSize = isShrunken ? CHAR_SIZE * 0.5 : CHAR_SIZE;

    const container = document.querySelector('.container') as HTMLElement;
    const ch = container ? container.clientHeight : window.innerHeight;

    projectilesRef.current.push({
      id: Math.random().toString(),
      x: charX.current + (currentCharSize / 2) - (curProjSize / 2),
      y: ch - 180 - curProjSize,
      isPiercing: isPiercing
    });
    playShootSound();
  };

  const resetGame = () => {
    setScore(0);
    scoreRef.current = 0;
    enemiesRef.current = [];
    projectilesRef.current = [];
    itemsRef.current = [];
    bombWavesRef.current = [];
    hasShieldRef.current = false;
    setHasShield(false);
    activeEffectsRef.current = { machineGunEnd: 0, shrinkEnd: 0, piercingEnd: 0 };
    setIsGameOver(false);
    setIsPaused(false);
    setIsSettingsOpen(false);
    setHasStarted(false);
    setIsScoreSubmitted(false);
  }

  const requestPermission = async () => {
    try {
      await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } });
      setPermission(true);
      window.location.reload();
    } catch {
      setPermission(false);
    }
  };

  if (permission === null) return <div>Checking Permissions...</div>;
  if (permission === false) return (
    <div className="container" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ color: 'white', marginBottom: 20 }}>카메라 권한이 필요합니다.</div>
      <button onClick={requestPermission} className="button">권한 요청</button>
    </div>
  );

  return (
    <div className="container" onPointerDown={handleTap}>
      <img src="/assets/images/background_sky.png" className="background-sky" alt="bg" />

      <video ref={videoRef} autoPlay playsInline muted className="webview" />

      <div className="gameUI">
        {itemsRef.current.map(item => (
          <div key={item.id} className="item" style={{ left: item.x, top: item.y, width: 30, height: 30 }}>
            <span style={{ fontSize: 18 }}>
              {item.type === 1 && '🛡️'}
              {item.type === 2 && '🔫'}
              {item.type === 3 && '🍄'}
              {item.type === 4 && '💣'}
              {item.type === 5 && '🌟'}
            </span>
          </div>
        ))}

        {projectilesRef.current.map(p => (
          <div key={p.id} className="projectile" style={{
            left: p.x,
            top: p.y,
            width: p.isPiercing ? PROJ_SIZE * 3 : PROJ_SIZE,
            height: p.isPiercing ? PROJ_SIZE * 3 : PROJ_SIZE
          }}>
            <img src="/assets/images/projectile_star_1773012599007.png" alt="projectile" />
          </div>
        ))}

        {enemiesRef.current.map(e => {
          let imgSrc = '/assets/images/obstacle_rock_1773013325914.png';
          if (e.type === 'enemy') imgSrc = '/assets/images/enemy_germ_1773012584667.png';
          if (e.type === 'enemy_blue') imgSrc = '/assets/images/enemy_germ_blue.png';
          if (e.type === 'enemy_green') imgSrc = '/assets/images/enemy_germ_green.png';
          if (e.type === 'yellow_germ') imgSrc = '/assets/images/enemy_yellow_germ.png';

          return (
            <div key={e.id} className="enemy" style={{
              left: e.x,
              top: e.y,
              width: ENEMY_SIZE * e.sizeMult,
              height: ENEMY_SIZE * e.sizeMult,
              opacity: e.hp === 1 && e.sizeMult > 1 ? 0.6 : 1
            }}>
              <img src={imgSrc} alt="enemy" />
            </div>
          );
        })}

        <div className="characterBox" style={{
          left: charDisplayX,
          top: (document.querySelector('.container')?.clientHeight || window.innerHeight) - 180,
          width: activeEffectsRef.current.shrinkEnd > Date.now() ? CHAR_SIZE * 0.5 : CHAR_SIZE,
          height: activeEffectsRef.current.shrinkEnd > Date.now() ? CHAR_SIZE * 0.5 : CHAR_SIZE,
        }}>
          {hasShield && <div className="shield" />}
          <img src="/assets/images/character_fly_1773012571396.png" className="characterImage" alt="character" />
        </div>

        {bombWavesRef.current.map(w => (
          <div key={w.id} className="bombWave" style={{ top: w.y }}>
            <img src="/assets/images/bomb_wave.png" alt="wave" />
          </div>
        ))}
      </div>

      <div className="topBar">
        <div className="scoreBoard">SCORE: {score}</div>
        <div className="menuContainer">
          <button className="menuBtn" onClick={(e) => { e.stopPropagation(); setIsSettingsOpen(!isSettingsOpen); }}>
            <span className="menuBtnText">⚙️</span>
          </button>
          <button className="menuBtn" onClick={(e) => { e.stopPropagation(); setIsPaused(p => !p); }}>
            <span className="menuBtnText">{isPaused ? '▶' : '⏸'}</span>
          </button>
        </div>
      </div>

      {isSettingsOpen && !isGameOver && (
        <div className="overlay" onClick={(e) => e.stopPropagation()}>
          <div className="pauseText">SETTINGS</div>
          <div style={{ display: 'flex', alignItems: 'center', margin: '20px 0' }}>
            <span style={{ color: 'white', fontSize: '1.5rem', marginRight: 20 }}>Sound Effects:</span>
            <button
              className="button"
              style={{ backgroundColor: soundEnabled ? '#44aaff' : '#777', padding: '10px 15px' }}
              onClick={() => setSoundEnabled(!soundEnabled)}
            >
              {soundEnabled ? 'ON' : 'OFF'}
            </button>
          </div>

          {soundEnabled && (
            <div style={{ display: 'flex', alignItems: 'center', marginBottom: 20 }}>
              <span style={{ color: 'white', fontSize: '1.5rem', marginRight: 20 }}>Volume: {Math.round(soundVolume * 100)}%</span>
              <button className="button" style={{ padding: '10px 15px', marginRight: 10 }} onClick={() => setSoundVolume(v => Math.max(0, v - 0.1))}>-</button>
              <button className="button" style={{ padding: '10px 15px' }} onClick={() => setSoundVolume(v => Math.min(1.0, v + 0.1))}>+</button>
            </div>
          )}

          <button className="button" style={{ marginTop: 20 }} onClick={() => setIsSettingsOpen(false)}>Close</button>
        </div>
      )}

      {isPaused && !isSettingsOpen && !isGameOver && (
        <div className="overlay" onClick={(e) => e.stopPropagation()}>
          <div className="pauseText">PAUSED</div>
          <button className="button" onClick={() => setIsPaused(false)}>Resume</button>
        </div>
      )}

      {!hasStarted && !isGameOver && !isSettingsOpen && (
        <div className="overlay" onClick={(e) => e.stopPropagation()}>
          <div className="pauseText">GERM BUSTER 🦠</div>
          <div className="instructionsContainer">
            <div className="startInstructions">👀 Move your head L/R to steer</div>
            <div className="startInstructions">👆 Tap the screen to shoot</div>
            <div className="startInstructions">💊 Grab items and avoid rocks!</div>
          </div>
          <button className="button" onClick={() => setHasStarted(true)}>START</button>
        </div>
      )}

      {isGameOver && (
        <div className="gameOverOverlay" onClick={(e) => e.stopPropagation()}>
          <div className="gameOverText">GAME OVER 😂</div>
          <div className="leaderboardContainer">
            <div className="leaderboardTitle">TOP 5</div>
            <div className="leaderboardHeader">
              <div className="leaderboardHeaderText" style={{ width: 60, textAlign: 'left' }}></div>
              <div className="leaderboardHeaderText" style={{ width: 100, textAlign: 'center' }}>SCORE</div>
              <div className="leaderboardHeaderText" style={{ width: 100, textAlign: 'right' }}>NAME</div>
            </div>

            {displayData.map((entry, index) => {
              const ranks = ['1ST', '2ND', '3RD', '4TH', '5TH'];
              let formattedName = entry.name ? entry.name.split('').join(' ') : '';
              const isCurrentNew = isGameOver && !isScoreSubmitted && activeRankIndex === index;

              return (
                <div key={index} className="leaderboardRow">
                  <div className="leaderboardRowText" style={{ color: index === 0 ? '#ffdd00' : '#00ffff', width: 60, textAlign: 'left' }}>{ranks[index] || (index + 1) + 'TH'}</div>
                  <div className="leaderboardRowText" style={{ color: index === 0 ? '#ffdd00' : '#00ffff', width: 100, textAlign: 'center' }}>{entry.score}</div>
                  {isCurrentNew ? (
                    <input
                      className="leaderboardRowText textInput"
                      style={{ color: index === 0 ? '#ffdd00' : '#00ffff', width: 100, textAlign: 'right', padding: 0, letterSpacing: 5 }}
                      autoFocus
                      maxLength={3}
                      value={initials}
                      onChange={handleInitialsChange}
                      placeholder="..."
                    />
                  ) : (
                    <div className="leaderboardRowText" style={{ color: index === 0 ? '#ffdd00' : '#00ffff', width: 100, textAlign: 'right' }}>{formattedName}</div>
                  )}
                </div>
              );
            })}

            <button className="retryButton" onClick={resetGame}>Retry</button>
          </div>
        </div>
      )}
    </div>
  );
}
