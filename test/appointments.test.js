const test=require("node:test");
const assert=require("node:assert/strict");
const {wallTime,validate,nextDue,reminderOffsets,isAppointmentCommand}=require("../lib/appointments-core");
test("Malta winter and summer conversion",()=>{assert.equal(new Date(wallTime("2027-01-03","14:30")).toISOString(),"2027-01-03T13:30:00.000Z");assert.equal(new Date(wallTime("2027-07-03","14:30")).toISOString(),"2027-07-03T12:30:00.000Z");});
test("invalid calendar and DST",()=>{assert.throws(()=>wallTime("2027-02-30","10:00"));assert.throws(()=>wallTime("2027-03-28","02:30"));assert.throws(()=>wallTime("2027-10-31","02:30"));});
test("reminders and past times",()=>{const now=Date.parse("2027-01-01T10:00:00Z");const a=validate({title:"Dentist",date:"2027-01-02",time:"10:00",reminderMinutes:[1440,60,60]},now);assert.equal(a.reminders.length,2);assert.equal(a.reminders[0].state,"skipped");assert.equal(nextDue(a.reminders),a.startsAt-3600000);});
test("English and Turkish offsets",()=>{assert.deepEqual(reminderOffsets("remind me 1 day before and 2 hours before"),[1440,120]);assert.deepEqual(reminderOffsets("1 gün önceden bildir"),[1440]);assert.equal(isAppointmentCommand("randevu oluştur"),true);});
test("bad reminder values",()=>assert.throws(()=>validate({title:"A",date:"2027-01-01",time:"12:00",reminderMinutes:[-1]},0)));

test("combined reminder offsets",()=>assert.deepEqual(reminderOffsets("one day and two hours before"),[1440,120]));

test("monthly recurrence clamps short months and preserves original day",()=>{const {recurrenceDates}=require("../lib/appointments-core");assert.deepEqual(recurrenceDates("2027-01-31",{frequency:"monthly",count:3}),["2027-01-31","2027-02-28","2027-03-31"]);assert.throws(()=>recurrenceDates("2027-01-31",{frequency:"monthly",count:25}));});
