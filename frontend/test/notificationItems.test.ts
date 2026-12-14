import assert from "node:assert/strict";
import test from "node:test";
import { alertState, target, visibleItems, type AlertItem } from "../src/notificationItems.ts";

const customer = {customerId:"c",customerName:"가상",title:"예시",read:false};
const event: AlertItem = {...customer,kind:"event",state:"upcoming",dueAt:"2026-12-14T14:00:00+09:00",id:"a",key:"a"};
const expiry: AlertItem = {...customer,kind:"contract",days:30,dueAt:"2027-01-13T00:00:00+09:00",id:"b",key:"b"};
const monthly: AlertItem = {kind:"monthly",id:"d",key:"d",state:"held",title:"안내",read:true,
  month:"2026-12",dueAt:"2026-12-14T11:00:00+09:00"};
const at = Date.parse("2026-12-14T12:00:00+09:00");

test("알림에서 해당 일정과 계약, 월간 발송 회차로 바로 이동할 수 있다", () => {
  assert.equal(target(event),"#customer/c/event/a");
  assert.equal(target(expiry),"#customer/c/contract/b");
  assert.equal(target(monthly),"#monthly/2026-12/d");
  assert.equal(alertState(expiry),"30일 전");
  assert.equal(alertState({...expiry,days:0}),"오늘 만료");
  assert.equal(alertState({...expiry,days:-2}),"만료일 2일 지남");
});

test("읽지 않은 알림과 임박한 일정을 우선 표시하고 유형 필터를 함께 적용한다", () => {
  const past: AlertItem = {...event, key:"p", state:"past", dueAt:"2026-12-13T09:00:00+09:00"};
  const items = [expiry,monthly,past,event];
  assert.deepEqual(visibleItems(items,"all",false,at),[event,expiry,past,monthly]);
  assert.deepEqual(visibleItems(items,"monthly",true,at),[]);
  assert.deepEqual(visibleItems(items,"event",true,at),[event,past]);
});
