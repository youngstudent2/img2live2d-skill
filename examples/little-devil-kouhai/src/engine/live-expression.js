// Resolve a temporary performance. No slider, tracker output or preset is mutated.
const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
const mix = (a,b,t) => a + (b-a)*t;
const ramp = (a,b,x) => { const t=clamp((x-a)/(b-a)); return t*t*(3-2*t); };

export class LiveExpression {
  constructor() { this.reset(); }
  reset() {
    this.smile = this.onTime = this.offTime = this.audioSmile = this.transition = 0;
    this.laugh = false;
  }

  resolve(base, id, preset, face, bs, audio, dt, automatic = true) {
    const p = { ...base, ...face };
    const manual = id !== 'smug';
    const requested = id === 'vowelA' || id === 'laughEyes';
    const score = k => clamp(bs?.[k] || 0);
    const mean = k => (score(k+'Left') + score(k+'Right')) * .5;
    const step = clamp(dt, 0, .1);
    const follow = (a,b,on,off) => mix(a,b,1-Math.exp(-step/(b>a?on:off)));
    const voice = audio ? clamp(audio.open/.14) : 0;
    const micTalking = audio && (audio.speaking || voice > .1);
    const vowels = ['vowelI','vowelUO','grin','pout'].includes(id);
    // A grimace exposes teeth too. A sustained bilateral brow press and
    // lip depression weaken smile evidence even if the corners stretch.
    const down = mean('browDown'), inner = score('browInnerUp');
    const tension = Math.max(ramp(.46,.80,down),ramp(.09,.45,mean('mouthFrown')));
    const corners = mean('mouthSmile');
    const rawSmile = face && automatic ? corners*(1-.63*tension) : 0;
    const cheek = Math.max(mean('cheekSquint'),mean('eyeSquint'));
    // A held smile can span several closed syllables. A wide vowel, wink,
    // raised brow or large jaw opening alone is never a laugh.
    this.smile = face ? follow(this.smile, ramp(.14,.91,rawSmile), .052,.125) : 0;
    const heard = automatic && audio ? clamp(audio.laughter || 0) : 0;
    this.audioSmile = follow(this.audioSmile,heard,.066,.16);
    const smile = face ? this.smile : this.audioSmile;
    const open = face?.mouthOpen ?? audio?.open ?? 0;
    const joy = face && rawSmile > .73 && (cheek > .24 || rawSmile > .89 || heard > .4);
    const signal = face ? joy && (open > .26 || open > .12 && heard > .5) : heard > .50;
    const retain = face ? (rawSmile > .68 || heard > .45 && rawSmile > .5) &&
      (cheek > .12 || rawSmile > .74) : heard > .29;
    this.onTime = signal ? this.onTime+step : 0;
    this.offTime = retain ? 0 : this.offTime+step;
    if (this.onTime >= (face ? .105 : .060)) this.laugh = true;
    if (this.offTime > .18 || !automatic || (!face && !heard && !audio)) this.laugh = false;
    const wantsLaugh = requested || (!manual && this.laugh);
    this.transition = clamp(this.transition + (wantsLaugh ? 1 : -1)*step/.110);
    const laugh = this.transition >= .5;
    if (face) {
      p.bodyAngleX = clamp(face.angleX*.52,-28,28);
      p.bodyAngleZ = clamp(face.angleZ*.54,-24,24);
      // A resting eye often reports 0.70–0.85 with a desktop webcam.
      // Lift the middle of the open range without reopening an actual blink.
      const lid = v => v + .19*ramp(.28,.71,v)*(1-ramp(.73,1,v));
      if (manual) {
        // The performer owns yaw, gaze and blinking. A preset can close
        // either lid, raise a brow, lean in or add an effect independently.
        for (const k of ['L','R']) {
          p['eyeOpen'+k] = clamp(lid(face['eyeOpen'+k])*preset['eyeOpen'+k],0,1.15);
          p['eyeSmile'+k] = Math.max(preset['eyeSmile'+k] ?? preset.eyeSmile,face['eyeSmile'+k]*.48);
          p['brow'+k+'Y'] = clamp(preset['brow'+k+'Y'] + face['brow'+k+'Y']*(requested ? .12 : .27),-1,1);
        }
        p.browAngle = clamp(preset.browAngle + face.browAngle*(requested ? .10 : .24),-1,1);
        p.bodyLeanZ = clamp(preset.bodyLeanZ + face.bodyLeanZ,-1,1);
        p.pupilScale = Math.min(preset.pupilScale,face.pupilScale);
        p.mouthX = clamp(preset.mouthX + face.mouthX*.55,-.65,.65);
        p.cheekPuff = Math.max(face.cheekPuff,preset.cheekPuff);
        p.tongueOut = Math.max(face.tongueOut,preset.tongueOut);
        p.mouthMood = clamp(preset.mouthMood + face.mouthMood*.30,-1,1);
      } else if (automatic) {
        const unhappy = Math.max(mean('mouthFrown'), tension*.72, inner*mean('mouthFrown')*1.8);
        // Strong gloom, tears, blush and shock remain opt-in.
        p.mouthMood = clamp(smile*.62 - unhappy*.78,-.76,.68);
        p.mouthForm -= .52*tension*corners;
        const asym = score('mouthSmileRight')-score('mouthSmileLeft');
        p.mouthX = clamp(p.mouthX + asym*.36,-.6,.6);
        p.pupilScale = Math.max(.90,p.pupilScale);
        const browLift = .93*smile*(1-.75*tension);
        // A depressed lip with partly raised inner brows differs from a
        // firm scowl. Never infer tears or shading from those shapes.
        const concern = ramp(.015,.16,mean('mouthFrown'))*(1-ramp(.74,.95,down));
        p.browAngle = mix(mix(p.browAngle*(p.browAngle<0 ? .54 : .91),.72,concern),.47,browLift);
        for (const k of ['L','R']) {
          const brow = p['brow'+k+'Y'];
          p['brow'+k+'Y'] = mix(brow*(brow<0 ? .46 : .90),.35,browLift);
          p['eyeSmile'+k] = Math.max(p['eyeSmile'+k]*(.34+.54*smile)*(1-.65*tension),smile*.72);
          p['eyeOpen'+k] = Math.min(1.065,lid(p['eyeOpen'+k]))*(1-.16*smile*cheek);
        }
      }
    } else if (!manual && this.audioSmile > .01) {
      p.eyeSmileL = p.eyeSmileR = Math.max(p.eyeSmile || 0,smile*.78);
      p.eyeOpenL *= 1 - smile*.54;
      p.eyeOpenR *= 1 - smile*.54;
      p.mouthMood = smile*.46;
      p.browLY = p.browRY = .22*smile;
      p.browAngle = .29*smile;
    }
    p.eyeSmile = (p.eyeSmileL+p.eyeSmileR)*.5;
    if (audio) {
      // Never add a posed jaw offset to a spoken syllable.
      p.mouthOpen = face ? mix(face.mouthOpen,audio.open,.68*voice) : audio.open;
      const rest = face ? p.mouthForm : manual && !vowels ? preset.mouthForm : .25;
      p.mouthForm = mix(rest,audio.form,face ? voice*.44 : voice);
      if (!face && !manual) p.mouthForm += smile*.17;
    }
    if (manual && !vowels && !laugh) {
      const bias = clamp(preset.mouthForm-.25,-.8,.55);
      if (face || voice) p.mouthForm += bias*(face ? .34 : .21*voice);
    }
    // Bias articulation towards the requested lip posture without pinning
    // the aperture. Retain rounded surprise even in the middle of a word.
    if (id === 'shock' || id === 'puzzled') p.mouthForm = mix(p.mouthForm,-.74,id==='shock' ? .78 : .54);
    if (id === 'pout') p.mouthForm = mix(p.mouthForm,-.70,.62);
    if (id === 'grin') p.mouthForm = mix(p.mouthForm,.68,.72);
    if (id === 'vowelI' || id === 'vowelUO') {
      const a = clamp(1 - Math.abs(p.mouthForm)/.50);
      p.mouthForm = mix(p.mouthForm,id==='vowelI' ? .68 : -.68,a*.83);
    }
    if (id === 'sad' || id === 'angry' || id === 'disdain') {
      p.mouthForm = mix(p.mouthForm,id==='sad' ? -.43 : -.27,.55);
    }
    // Do not leave a tongue or puff over an articulated syllable. When
    // the camera is the only source, a real held gesture takes precedence.
    const release = micTalking ? 1 : face ? ramp(.055,.21,face.mouthOpen) : 0;
    if (release) {
      p.cheekPuff *= 1-release*.94;
      p.tongueOut *= 1-release;
      p.mouthShrug *= 1-release*.65;
      if (!manual) p.mouthX *= 1-release*.32;
    }
    if (p.cheekPuff > .1 && p.mouthOpen < .20) {
      const puff = ramp(.1,.82,p.cheekPuff)*(1-ramp(.045,.20,p.mouthOpen));
      p.mouthForm = mix(p.mouthForm,-.53,puff);
      p.mouthMood = mix(p.mouthMood,-.64,puff);
      p.mouthShrug = mix(p.mouthShrug,-.20,puff);
    }
    if (laugh) {
      p.mouthOpen = Math.min(.48,p.mouthOpen);
      p.tongueOut = p.cheekPuff = 0;
      p.mouthShrug *= .20;
      p.mouthX *= .28;
      if (!manual) {
        p.eyeSmileL = Math.max(p.eyeSmileL,.74);
        p.eyeSmileR = Math.max(p.eyeSmileR,.74);
        p.mouthMood = Math.max(p.mouthMood,.27);
        p.browLY = mix(p.browLY,.29,.64);
        p.browRY = mix(p.browRY,.29,.64);
        p.browAngle = mix(p.browAngle,.46,.71);
      }
    }
    // Distinguish a deliberate or tracked expression from leftover preset weights.
    p.liveLaugh = Number(laugh);
    p.liveLaughBlend = this.transition;
    p.liveSmile = smile;
    p.mouthForm = clamp(p.mouthForm,-.65,.68);
    p.mouthOpen = clamp(p.mouthOpen,0,face?.mouthOpen != null ? .60 : .54);
    return p;
  }
}
