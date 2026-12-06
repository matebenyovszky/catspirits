import { expect, it } from 'vitest';
import { HandClosure, TwoHandZoom } from './index';
import { HandGestures } from '../../galaxy/gestures';
import { RobotGestureHands } from '../../robot/RobotGestureHands';
import { handFixture } from '../../robot/handFixture';
import { HandCursorGestures } from '../../../ui/hand/HandCursorGestures';
import type { HandSide } from '../HandAssociation';
import type { HandLandmarks } from '../types';

const screen = { width: 800, height: 600, allowDrag: false };
function hand(side: HandSide, ratio: number): HandLandmarks {
  const x = side === 'Left' ? .72 : .28;
  const points = handFixture(0,false,x).landmarks;
  points[4] = { ...points[8], x: points[8].x - ratio * .11 };
  if (side === 'Left') for (const point of points) point.x = 2*x-point.x;
  return { side, points, score: .98 };
}
function frame(time: number, hands: HandLandmarks[]) {
  return {...handFixture(time), landmarks: hands[0].points, armLandmarks: [], hands};
}

it.each(['Left','Right'] as const)('reports identical %s pinch edges in the menu, Galaxy and robot with both hands visible', side => {
  const menu=new HandCursorGestures(), galaxy=new HandGestures(), robot=new RobotGestureHands();
  robot.setGesture('pinch');
  const other=side==='Left'?'Right':'Left';
  let time=0;
  const sample=(ratio:number, expected:'down'|'up'|null)=>{
    time+=40;
    const hands=[hand(other,.9),hand(side,ratio)];
    if(time%80===0)hands.reverse();
    const f=frame(time,hands);
    const cursor=menu.update(f,time,screen);
    const sky=galaxy.update(hands,time,4/3,screen).hands.find(h=>h.side===side);
    const grip=robot.update(f,time,expected==='up');
    expect(cursor?.point.edge ?? null).toBe(expected);
    expect(sky?.cursor.edge ?? null).toBe(expected);
    expect(grip?.point.edge ?? null).toBe(expected);
    if(expected) { expect(cursor?.side).toBe(side); expect(grip?.side).toBe(side); }
  };
  for(let i=0;i<6;i++)sample(.9,null);
  sample(.48,'down'); sample(.46,null); sample(.85,'up');
  sample(.66,null); sample(.50,null); sample(.39,null); sample(.39,'down'); sample(.82,'up');
});

it('keeps the original hand in charge of a held object through disappearance and reacquisition',()=>{
  const robot=new RobotGestureHands(); robot.setGesture('pinch');
  let t=0;
  const send=(hands:HandLandmarks[],holding=false)=>robot.update(frame(t+=40,hands),t,holding);
  for(let i=0;i<7;i++)send([hand('Right',.9),hand('Left',.9)]);
  expect(send([hand('Right',.9),hand('Left',.16)])?.side).toBe('Left');
  for(let i=0;i<7;i++)expect(send([hand('Right',.9)],true)).toBeUndefined();
  for(let i=0;i<6;i++)expect(send([hand('Left',.88),hand('Right',.88)],true)?.point.armed).toBe(false);
  expect(send([hand('Left',.15),hand('Right',.9)],true)?.point).toMatchObject({closed:true,grip:null});
  expect(send([hand('Left',.9),hand('Right',.9)],true)?.point.grip).toBe('open');
});

it('recognizes a whole-hand close independently of thumb contact',()=>{
  const closure=new HandClosure(), sequence=(closed:boolean,start:number)=>{
    const points=handFixture(start,closed).landmarks;
    points[4]={...points[8],x:points[8].x+.16};
    for(let i=0;i<3;i++)closure.update({points},start+i*40,4/3);
    return closure.update({points},start+120,4/3);
  };
  expect(sequence(false,0)?.posture).toBe('open');
  expect(sequence(true,160)).toMatchObject({posture:'closed',changed:true});
  expect(sequence(false,320)).toMatchObject({posture:'open',changed:true});
});

it('zooms in and out, consumes releases and starts from unity after tracking loss',()=>{
  const gesture=new TwoHandZoom();
  const pair=(gap:number)=>[.5-gap/2,.5+gap/2].map(x=>({contact:{x,y:.5}}));
  expect(gesture.update(pair(.3),0,1,screen).grab?.zoom).toBe(1);
  expect(gesture.update(pair(.45),40,1,screen).grab!.zoom).toBeGreaterThan(1);
  expect(gesture.update(pair(.2),80,1,screen).grab!.zoom).toBeLessThan(1);
  expect(gesture.update([],120,1,screen,true)).toEqual({cancel:true});
  expect(gesture.update(pair(.6),160,1,screen).grab).toEqual({dx:0,dy:0,zoom:1});
  expect(gesture.update(pair(.6).slice(1),200,1,screen)).toEqual({cancel:true});
  expect(gesture.update([],240,1,screen)).toEqual({cancel:true});
  expect(gesture.update([],280,1,screen)).toEqual({cancel:false});
});
