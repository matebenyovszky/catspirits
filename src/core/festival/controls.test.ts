import { expect, it } from 'vitest';
import { FestivalControls, horizontalAngle } from './controls';
import { handFixture } from '../robot/handFixture';
import { type SwordFrame, SWORD_MAX_AGE_MS } from '../tracking/sword/types';

const hand = (t: number, action = false, overControl = false) => ({
  frame: handFixture(t), x: .93, y: .44, action, overControl,
});

const wand = (t:number,x=.5,y=.45,dx=.18,dy=0,media=t):SwordFrame => ({
  base:{x:1-x+dx,y:y-dy}, tip:{x:1-x,y}, timestampMs:t, mediaTimeMs:media,
  source:'four-ring-2d', visibleRings:4, confidence:.95, imageAspectRatio:16/9,
});

it('uses the mirrored measured tip and latches a slash for exactly one game tick',()=>{
  const controls=new FestivalControls();
  controls.sword(wand(100,.35),100,false);
  controls.sword(wand(145,.45),150,false);
  controls.sword(wand(165,.46),170,false);
  const hit=controls.read(170,true)!;
  expect(hit).toMatchObject({action:true,angle:0});
  expect(hit.x).toBeCloseTo(.46);
  expect(controls.read(185,true)?.action).toBe(false);
  controls.sword(wand(200,.62),205,false);
  expect(controls.read(210,true)?.action).toBe(false);
});

it('does not renew a stale wand from duplicates, late messages, or a repeated media frame',()=>{
  const controls=new FestivalControls();
  controls.sword(wand(200,.5,.4,.15,0,20),202,false);
  controls.sword(wand(190,.38,.4,.15,0,10),210,false);
  controls.sword(wand(255,.34,.4,.15,0,20),258,false);
  expect(controls.read(265,true)).toMatchObject({x:.5,action:false});
  expect(controls.read(201+SWORD_MAX_AGE_MS,true)).toBeNull();
  controls.sword(wand(330,.34,.4,.15,0,20),333,false);
  expect(controls.read(335,true)).toBeNull();
  controls.sword(wand(340,.33),345,false);
  expect(controls.read(345,true)?.action).toBe(false);
});

it('starts a new motion baseline after explicit loss, media rewind, and invalid geometry',()=>{
  const controls=new FestivalControls();
  controls.sword(wand(100),101,false);controls.sword(null,115,false);
  controls.sword(wand(98,.7),120,false);expect(controls.read(120,true)).toBeNull();
  controls.sword(wand(130,.8),135,false);
  controls.sword(wand(145,.4,.45,.15,0,10),150,false);
  expect(controls.read(150,true)?.action).toBe(false);
  controls.sword(wand(160,.4,.4,0,0),165,false);expect(controls.read(165,true)).toBeNull();
  controls.sword(wand(170,.56),171,false);expect(controls.read(171,true)?.action).toBe(false);
});

it('allows one hold-to-place per stop and rearms after deliberately moving the wand',()=>{
  const controls=new FestivalControls();
  const sample=(t:number,x:number)=>{controls.sword(wand(t,x),t,true);return controls.read(t,true)?.action;};
  const actions=[];
  for(let i=0;i<25;i++)if(sample(i*50,i<15?.55:.72))actions.push(i);
  expect(actions).toEqual([10]);
  expect(sample(1250,.72)).toBe(true);expect(sample(1300,.72)).toBe(false);
});

it('measures physical slope in camera aspect units and holds the tilt sign across vertical jitter',()=>{
  const controls=new FestivalControls();
  controls.sword(wand(10,.5,.65,.1,.1),12,false);
  expect(controls.read(12,true)?.angle).toBeCloseTo(Math.atan(9/16));
  controls.sword(wand(60,.5,.65,.003,.27),62,false);
  const nearVertical=controls.read(62,true)!.angle;
  controls.sword(wand(100,.5,.65,-.002,.27),102,false);
  expect(controls.read(102,true)!.angle).toBeCloseTo(nearVertical,1);
  expect(horizontalAngle(.1,.4)).toBe(horizontalAngle(-.1,-.4));
  expect(horizontalAngle(0,-1)).toBe(horizontalAngle(0,1));
});

it('uses the mapped playfield point and latches a pinch once across duplicate or late frames',()=>{
  const controls=new FestivalControls();
  controls.hand(hand(380,true),380); expect(controls.read(381,true)?.action).toBe(false);
  controls.hand(hand(400,true),400);controls.hand(hand(465),465);
  controls.hand(hand(465),470);controls.hand(hand(430),475);
  expect(controls.read(480,true)).toMatchObject({x:.93,y:.44,action:true});
  expect(controls.read(481,true)?.action).toBe(false);
});

it('clears a pending pinch over Pause, after switching hands, or after tracking loss',()=>{
  const c=new FestivalControls();
  c.hand(hand(165,true),165);
  c.hand(hand(185,false,true),185);
  expect(c.handOverControl).toBe(true);
  expect(c.read(185,true)?.action).toBe(false);
  c.hand(hand(245,true),245);
  c.hand({...hand(265),frame:{...handFixture(265),handedness:'left'}},265);
  expect(c.read(270,true)?.action).toBe(false);
  expect(c.read(666,true)).toBeNull();
  c.hand(hand(670,true),670);c.hand(null,671);
  expect(c.read(672,true)).toBeNull();
  c.hand(hand(NaN),680);expect(c.read(680,true)).toBeNull();
});

it('accepts a deliberate pinch from the other hand during continuous hand navigation', () => {
  const c = new FestivalControls();
  c.hand({...hand(100),frame:{...handFixture(100),handedness:'right'}},100);
  c.hand({...hand(150,true),frame:{...handFixture(150),handedness:'left'}},150);
  expect(c.read(151,true)?.action).toBe(true);
});

it('uses both palms as a mirrored segment and keeps its tilt when the detector swaps hands',()=>{
  const controls = new FestivalControls();
  const observation = (time:number,side:string,x:number,y:number) => ({
    side, score:.98, points:handFixture(time,false,x,y+.03).landmarks,
  });
  const a=observation(100,'Left',.65,.3), b=observation(100,'Right',.25,.5);
  const pair=(time:number,hands:typeof a[])=>({...handFixture(time),imageAspectRatio:2,hands});
  for (const [t,hands] of [[100,[a,b]],[140,[b,a]]] as const) {
    controls.twoHands(pair(t,[...hands]),t);
    const input=controls.read(t,true)!;
    expect(input.x).toBeCloseTo(.55); expect(input.y).toBeCloseTo(.4);
    expect(input.angle).toBeCloseTo(Math.atan(.2/.8)); expect(input.action).toBe(false);
  }
  controls.twoHands(pair(170,[a]),170);
  controls.twoHands(pair(160,[a,b]),171);
  expect(controls.read(172,true)).toBeNull();
  controls.twoHands(pair(230,[a,a]),230);
  expect(controls.read(231,true)).toBeNull();
  controls.twoHands(pair(260,[a,b]),260);
  expect(controls.read(700,true)).toBeNull();
});
