import {expect, it} from 'vitest';
import {CursorOwnership} from './CursorOwnership';
const pointer=(type:string, x:number, id=1) => ({type, pointerId:id, clientX:x, clientY:10} as PointerEvent);

it('keeps a physical press through release, ignores hand jitter and accepts a fresh pinch',()=>{
  const ownership=new CursorOwnership();
  expect(ownership.physical(pointer('pointerdown',30),false,0)).toBe('take');
  expect(ownership.hand(.2,.2,true,400)).toBe(false);
  ownership.physical(pointer('pointerup',30),false,450);
  expect(ownership.hand(.22,.2,false,1000)).toBe(false);
  expect(ownership.hand(.22,.2,true,1010)).toBe(true);
});
it('blocks a conflicting physical press and its click even after the hand releases',()=>{
  const ownership=new CursorOwnership();
  expect(ownership.physical(pointer('pointerdown',30),true,0)).toBe('block');
  expect(ownership.physical(pointer('pointerup',30),false,140)).toBe('block');
  expect(ownership.blocksClick(1)).toBe(true);
  expect(ownership.blocksClick(0)).toBe(false);
  expect(ownership.physical(pointer('pointerdown',30),false,160)).toBe('take');
  expect(ownership.blocksClick(1)).toBe(false);
});
it('discards camera motion made during native capture and accepts a deliberate open-hand move afterwards',()=>{
  const ownership=new CursorOwnership();
  ownership.physical(pointer('pointerdown',30),false,0);
  expect(ownership.hand(.2,.2,false,0)).toBe(false);
  expect(ownership.hand(.8,.4,false,400)).toBe(false);
  ownership.physical(pointer('pointerup',30),false,450);
  expect(ownership.hand(.8,.4,false,800)).toBe(false);
  expect(ownership.hand(.9,.4,false,850)).toBe(true);
});
