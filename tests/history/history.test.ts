import {it,expect,vi,afterEach} from "vitest";
import {MARKS,dueMarks,evaluate,survival,type CohortMember} from "@/history/cohort";
import {frame,HOUR,HOURS,replayHour,type Candle} from "@/history/replay";

afterEach(()=>{vi.useRealTimers();});
it("only scores observed marks once, at or after the exact boundary",()=>{
  vi.useFakeTimers();
  const t0=Date.UTC(2026,11,10);
  vi.setSystemTime(t0);
  let m:CohortMember={pool:"pool",token:"t",symbol:"T",launchpad:"venue",seenAt:t0,t0,results:{}};
  for(const mark of MARKS){
    vi.setSystemTime(t0+mark.ms-1);
    expect(dueMarks(m,Date.now())).toEqual([]);
    expect(evaluate(m,Date.now(),1,1000)).toBe(m);
    vi.advanceTimersByTime(1);
    expect(dueMarks(m,Date.now())).toEqual([mark.id]);
    expect(evaluate(m,Date.now(),null,1000)).toBe(m);
    m=evaluate(m,Date.now(),mark.id==="7d"?999.99:1000,1000);
    expect(m.results[mark.id]?.alive).toBe(mark.id!=="7d");
    expect(evaluate(m,Date.now(),0,1000)).toBe(m);
  }
  expect(survival([m]).filter(r=>r.launchpad==="all")).toHaveLength(3);
});
it("advances monotonically, excludes incomplete candles and leaves gaps unknown",()=>{
  const rows:Candle[]=[[HOUR,2,4,1,4,12],[0,1,2,1,2,2],[3*HOUR,1,50,1,50,1e8]];
  expect(frame(rows,HOUR)).toMatchObject({price:2,heat:null});
  expect(frame(rows,2*HOUR)).toEqual({price:4,volume:12,change:300,baselineN:1,heat:6});
  expect(frame(rows,3*HOUR)).toBeNull();
  let t=1;
  for(let i=1;i<=HOURS;i++){
    expect(t).toBe(i);
    t=replayHour(t,"advance");
  }
  expect(t).toBe(168);
  expect(replayHour(t,-30)).toBe(1);
});
