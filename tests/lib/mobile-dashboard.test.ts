import { describe, expect, it } from "vitest";
import { googleReviewLink, mobileRevenueBuckets } from "@/lib/mobile-dashboard";

describe("mobile dashboard revenue", () => {
  it("conserves revenue across all buckets including refunds", () => {
    const points = Array.from({length:31},(_,i)=>({date:"2026-12-"+String(i+1).padStart(2,"0"),label:"",revenue:i===8?-300:i*5}));
    const out=mobileRevenueBuckets(points);
    expect(out.length).toBeLessThanOrEqual(10);
    expect(out.reduce((sum,row)=>sum+row.revenue,0)).toBe(points.reduce((sum,row)=>sum+row.revenue,0));
    expect(out[0]?.from).toBe("2026-12-01");
    expect(out.at(-1)?.to).toBe("2026-12-31");
  });
  it("fills absent days with zero within loaded period",()=>{
    const rows=mobileRevenueBuckets([{date:"2026-12-25",label:"",revenue:600}],10,{from:"2026-12-21",to:"2026-12-25"});
    expect(rows.map(row=>row.revenue)).toEqual([0,0,0,0,600]);
  });
  it("returns valid single-day and empty periods",()=> {
    expect(mobileRevenueBuckets([])).toEqual([]);
    expect(mobileRevenueBuckets([{date:"2026-12-25",label:"25",revenue:-20}])).toEqual([{label:"25/12",revenue:-20,from:"2026-12-25",to:"2026-12-25"}]);
  });
});
describe("official review links",()=>{
  it("accepts official secure links",()=>{
    expect(googleReviewLink("https://g.page/r/test/review")).toBe("https://g.page/r/test/review");
    expect(googleReviewLink("https://search.google.com/local/writereview?placeid=test")).not.toBeNull();
    expect(googleReviewLink("https://maps.app.goo.gl/test")).not.toBeNull();
  });
  it("rejects dangerous schemes, credentials and lookalike hosts",()=>{
    for(const value of ["javascript:alert(1)","http://g.page/r/test","https://g.page.evil.example/","https://g.page@evil.example/","https://user@g.page/","https://g.page:444/","not a link"]) expect(googleReviewLink(value)).toBeNull();
  });
});
