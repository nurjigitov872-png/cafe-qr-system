const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const { mkdtemp, realpath, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { basename, dirname, join } = require("node:path");
const { createServer } = require("node:net");
const mongoose = require("mongoose");

const executable = process.env.RESERVATION_TEST_MONGOD;
test("isolated MongoDB enforces booking, delivery, payment and notification rules", { skip: !executable, timeout: 90_000 }, async t => {
  const socket = createServer();
  await new Promise(resolve => socket.listen(0, "127.0.0.1", resolve));
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  const tempRoot = await realpath(tmpdir());
  const dbpath = await realpath(await mkdtemp(join(tempRoot, "cafe-booking-mongo-")));
  const url = "mongodb://127.0.0.1:" + port;
  const replica = spawn(executable, ["--bind_ip", "127.0.0.1", "--port", String(port), "--replSet", "bookingtest", "--dbpath", dbpath], { stdio: "ignore" });
  const closed = new Promise(resolve => { replica.once("close", resolve); replica.once("error", resolve); });
  const { MongoClient } = mongoose.mongo;
  const direct = new MongoClient(url + "/?directConnection=true", { serverSelectionTimeoutMS: 30_000 });
  let server;

  try {
    await direct.connect();
    await direct.db("admin").command({ replSetInitiate: {
      _id: "bookingtest", members: [{ _id: 0, host: "127.0.0.1:" + port }],
    } });
    await mongoose.connect(url + "/cafe_booking_test?replicaSet=bookingtest");
    process.env.RESERVATION_CONTACT_KEY = crypto.randomBytes(32).toString("hex");
    process.env.JWT_SECRET = crypto.randomBytes(48).toString("hex");
    process.env.ADMIN_USERNAME = "booking-test-admin";

    const service = require("../src/utils/reservations");
    const Reservation = require("../src/models/Reservation");
    const TableSlot = require("../src/models/TableSlot");
    const { signToken } = require("../src/middleware/auth");
    const express = require("express");
    await service.initializeReservations();
    const app = express();
    app.use(express.json());
    app.set("reservationsReady", true);
    app.use(require("../src/routes/reservationRoutes"));
    server = app.listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    const base = "http://127.0.0.1:" + server.address().port;
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bishkek" }).format(Date.now() + 86_400_000);
    const body = { day, time: "10:00", tableNumber: 1, guestCount: 2, name: "Synthetic Guest", phone: "+996700000001" };
    const admin = signToken({ role: "admin" }, process.env.ADMIN_USERNAME);
    const request = (path, method, payload, token) => fetch(base + path, {
      method, headers: { "Content-Type": "application/json", ...(token && { Authorization: "Bearer " + token }) },
      body: payload && JSON.stringify(payload),
    });

    const attempts = await Promise.all([
      request("/", "POST", body),
      request("/", "POST", { ...body, time: "12:00" }),
    ]);
    assert.deepEqual(attempts.map(response => response.status).sort(), [201, 409]);
    const winner = await attempts.find(response => response.ok).json();
    const id = winner.reservation.id;
    assert.equal(await Reservation.countDocuments(), 1);
    assert.equal(await TableSlot.countDocuments(), 135);
    assert.equal(winner.reservation.contact, undefined);
    assert.equal((await request("/" + id)).status, 403);
    const otherReservation = signToken({ role: "reservation" }, "000000000000000000000002");
    const orderToken = signToken({ role: "customer" }, id);
    for (const token of [otherReservation, orderToken]) {
      assert.equal((await request("/" + id, "GET", null, token)).status, 403);
    }
    const receipt = await request("/" + id, "GET", null, winner.token);
    assert.equal(receipt.status, 200);
    assert.equal(receipt.headers.get("Cache-Control"), "no-store");
    const publicResult = await receipt.json();
    assert.equal(publicResult.status, "pending");
    assert.equal(publicResult.contact, undefined);
    assert.equal((await request("/admin/calendar?day=" + day)).status, 401);
    const calendar = await (await request("/admin/calendar?day=" + day, "GET", null, admin)).json();
    assert.equal(calendar.tables.length, 12);
    assert.deepEqual(calendar.reservations[0].contact, { name: body.name, phone: body.phone });
    const availability = await (await request("/availability?" + new URLSearchParams({ day, time: "12:00", guests: 2 }))).json();
    assert.equal(availability.tables[0].available, false);
    assert.equal(availability.tables[0].contact, undefined);
    const stored = await Reservation.findById(id).select("+contact").lean();
    assert.equal(stored.contact.includes(body.phone), false);

    await Reservation.updateOne({ _id: id }, { holdUntil: new Date(0) });
    assert.equal((await request("/admin/" + id, "PATCH", { status: "confirmed" }, admin)).status, 409);
    clearInterval(await service.maintainReservations());
    assert.equal(await TableSlot.countDocuments(), 0);
    assert.equal((await Reservation.findById(id).select("+contact").lean()).contact, undefined);
    const retried = await request("/", "POST", body);
    assert.equal(retried.status, 201);
    const fresh = await retried.json();
    assert.equal((await request("/admin/" + fresh.reservation.id, "PATCH", { status: "confirmed" }, admin)).status, 200);
    assert.equal((await request("/" + fresh.reservation.id + "/cancel", "PATCH", null, fresh.token)).status, 200);
    assert.equal(await TableSlot.countDocuments(), 0);

    await t.test("reservation floor plan, overlap, tickets and persistent Telegram queues", async () => {
      const DiningTable = require("../src/models/DiningTable");
      const FloorPlan = require("../src/models/FloorPlan");
      const Wait = require("../src/models/ReservationWait");
      const { Job } = require("../src/models/CustomerTelegram");
      const { slotsFor } = require("../src/utils/bookingTime");
      const oldStage = process.env.APP_ENV;
      const oldSmart = process.env.SMART_TELEGRAM_ENABLED;
      const oldCustomer = process.env.CUSTOMER_TELEGRAM_ENABLED;
      const testEventIds = [];
      const telegramAdmin = mongoose.connection.collection("smartTelegramEvents");
      const MenuProduct = require("../src/models/Product");
      let testProduct;
      Object.assign(process.env, { APP_ENV: "staging", SMART_TELEGRAM_ENABLED: "true", CUSTOMER_TELEGRAM_ENABLED: "true" });
      try {
        const adminStage = signToken({ role: "admin" }, process.env.ADMIN_USERNAME);
        const read = async (range, selectedDay = day) => (await request("/admin/calendar?day=" + selectedDay + "&range=" + range, "GET", null, adminStage)).json();
        const calendar = await read("month");
        assert.equal(calendar.tables.length, 12);
        assert.equal(calendar.zones.length, 4);
        const originalTables = await DiningTable.find({ number: { $lte: 12 } }).sort({ number: 1 }).select("_id number capacity").lean();
        assert.equal((await request("/admin/layout", "PUT", { action: "move", revision: 0, number: 1, row: 4, column: 2 })).status, 401);
        const edit = payload => request("/admin/layout", "PUT", payload, adminStage);
        const move = { action: "move", revision: 0, number: 1, row: 4, column: 2 };
        assert.equal((await edit(move)).status, 200);
        assert.equal((await edit(move)).status, 409);
        assert.equal((await edit({ action: "zone", revision: 1, id: "terrace", name: "Synthetic terrace" })).status, 200);
        assert.equal((await edit({ action: "table", revision: 2, number: 13, capacity: 10, zone: "terrace",
          row: 4, column: 3, active: true })).status, 200);
        await service.initializeReservations();
        const preservedTables = await DiningTable.find({ number: { $lte: 12 } }).sort({ number: 1 }).select("_id number capacity").lean();
        assert.deepEqual(preservedTables, originalTables);
        const preservedPlan = await FloorPlan.findOne({ key: service.planKey }).lean();
        assert.equal(preservedPlan.revision, 3);
        assert.equal(preservedPlan.positions.find(position => position.number === 1).row, 4);
        assert.equal((await DiningTable.findOne({ number: 13 })).capacity, 10);
        assert.equal((await Reservation.findById(fresh.reservation.id)).status, "cancelled");
        assert.equal((await request("/", "POST", { ...body, guestCount: 3 })).status, 409);
        testProduct = await MenuProduct.create({ name: "Synthetic preorder", price: 100, category: "Tests" });
        const preorder = [{ productId: String(testProduct._id), qty: 2, name: "Untrusted name" }];
        const concurrent = await Promise.all([
          request("/", "POST", { ...body, time: "11:00", occasion: "birthday", note: "Synthetic note", preorder }),
          request("/", "POST", { ...body, time: "11:30", preorder }),
        ]);
        assert.deepEqual(concurrent.map(response => response.status).sort(), [201, 409]);
        const winner = await concurrent.find(response => response.ok).json();
        testEventIds.push(winner.reservation.id);
        assert.equal(winner.reservation.preorder[0].name, testProduct.name);
        const ticket = winner.reservation.ticket;
        assert.match(ticket, /^cafe-booking\.[a-f0-9]{24}\.[A-Za-z0-9_-]{43}$/);
        assert.equal((await request("/admin/ticket", "POST", { ticket }, winner.token)).status, 403);
        const checkTicket = value => request("/admin/ticket", "POST", { ticket: value }, adminStage);
        assert.equal((await checkTicket(ticket)).status, 409);
        assert.equal((await checkTicket(ticket.slice(0, -2) + (ticket.at(-2) === "A" ? "B" : "A") + ticket.at(-1))).status, 404);
        assert.equal((await request("/admin/" + winner.reservation.id, "PATCH", { status: "confirmed" }, adminStage)).status, 200);
        const verified = await checkTicket(ticket);
        assert.equal(verified.status, 200);
        const scanned = await verified.json();
        assert.equal(+new Date(scanned.checkInOpensAt), +new Date(scanned.startsAt) - 30 * 60_000);
        const change = status => request("/admin/" + winner.reservation.id, "PATCH", { status }, adminStage);
        const tooEarly = await change("arrived");
        assert.equal(tooEarly.status, 409);
        assert.equal((await tooEarly.json()).code, "check_in_too_early");
        assert.equal((await (await checkTicket(ticket)).json()).status, "confirmed");
        assert.equal((await edit({ action: "archive", revision: 3, number: 1 })).status, 409);

        const waiting = async () => request("/waiting-list", "POST", { ...body, guestCount: 10, time: "18:00" });
        const waitingResponses = await Promise.all([waiting(), waiting()]);
        assert.deepEqual(waitingResponses.map(response => response.status).sort(), [201, 409]);
        const queued = await waitingResponses.find(response => response.ok).json();
        testEventIds.push(queued.wait.id);
        assert.equal((await request("/waiting-list/" + queued.wait.id, "GET", null, winner.token)).status, 403);
        assert.equal((await request("/telegram/current")).status, 403);
        const table = await DiningTable.findOne({ number: 2 }).lean();
        const slot = slotsFor(day, "14:30", calendar.settings);
        const telegram = await service.createReservation(table, 2, slot, body.name, body.phone,
          { telegramId: "12345678" });
        testEventIds.push(String(telegram._id));
        await service.changeReservation(telegram._id, "confirmed");
        const reminderTime = new Date(+slot.startsAt - 30 * 60_000);
        await service.maintainReservationQueue(reminderTime);
        await service.maintainReservationQueue(reminderTime);
        assert.deepEqual((await Wait.findById(queued.wait.id)).matchedTables, [13]);
        assert.equal(await telegramAdmin.countDocuments({ entityId: String(queued.wait.id), kind: "reservation.wait_available" }), 1);
        const jobs = await Job.find({ _id: { $in: ["new", "confirmed", "reminder"].map(kind => `reservation:${telegram._id}:${kind}`) } }).lean();
        assert.equal(jobs.length, 3);
        assert.ok(jobs.every(job => !job.chat && service.reservationRecipient(job.reservationRecipient) === "12345678"));
        const checkInNow = Date.now();
        const startsAt = new Date(checkInNow + 30 * 60_000);
        const checkInDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bishkek" }).format(startsAt);
        const availability = async () => {
          const time = concurrent[0].ok ? "11:00" : "11:30";
          const response = await request("/availability?" + new URLSearchParams({ day, time, guests: 2 }));
          assert.equal(response.status, 200);
          return (await response.json()).tables.find(entry => entry.number === 1).state;
        };
        await Reservation.updateOne({ _id: winner.reservation.id }, { $set: {
          startsAt, endsAt: new Date(checkInNow + 120 * 60_000),
        } });
        const arrivals = await Promise.all([change("arrived"), change("arrived")]);
        assert.deepEqual(arrivals.map(response => response.status), [200, 200]);
        assert.equal((await arrivals[0].json()).status, "arrived");
        assert.equal((await (await checkTicket(ticket)).json()).status, "arrived");
        assert.equal((await (await request("/" + winner.reservation.id, "GET", null, winner.token)).json()).status, "arrived");
        const arrivedCalendar = await read("day", checkInDay);
        assert.equal(arrivedCalendar.tables.find(table => table.number === 1).state, "booked");
        assert.equal(arrivedCalendar.reservations.find(entry => entry.id === winner.reservation.id).status, "arrived");
        assert.equal(await availability(), "booked");
        assert.equal(await telegramAdmin.countDocuments({ entityId: winner.reservation.id, kind: "reservation.arrived" }), 1);
        assert.ok(await TableSlot.countDocuments({ reservationId: winner.reservation.id }));
        const completions = await Promise.all([change("completed"), change("completed")]);
        assert.deepEqual(completions.map(response => response.status), [200, 200]);
        assert.equal((await completions[0].json()).status, "completed");
        assert.equal(await TableSlot.countDocuments({ reservationId: winner.reservation.id }), 0);
        assert.equal(await telegramAdmin.countDocuments({ entityId: winner.reservation.id, kind: "reservation.completed" }), 1);
        const completedCalendar = await read("day", checkInDay);
        assert.equal(completedCalendar.tables.find(table => table.number === 1).state, "free");
        assert.equal(completedCalendar.reservations.find(entry => entry.id === winner.reservation.id).status, "completed");
        assert.equal(await availability(), "free");
        const ownerAfter = await (await request("/" + winner.reservation.id, "GET", null, winner.token)).json();
        assert.equal(ownerAfter.status, "completed");
        assert.equal(ownerAfter.ticket, undefined);
        assert.equal((await (await checkTicket(ticket)).json()).status, "completed");
        const replay = await change("arrived");
        assert.equal(replay.status, 409);
        assert.equal((await replay.json()).code, "check_in_closed");
        assert.equal((await request("/waiting-list/" + queued.wait.id + "/cancel", "PATCH", null, queued.token)).status, 200);
        await service.changeReservation(telegram._id, "cancelled");
        assert.equal(await telegramAdmin.countDocuments({ entityId: String(telegram._id), kind: "reservation.reminder" }), 0);
        assert.equal(await Job.countDocuments({ _id: `reservation:${telegram._id}:reminder`, due: { $exists: true } }), 0);
        const vip = await (await request("/", "POST", {
          ...body, tableNumber: 7, time: "16:30", deposit: { provider: "finik", status: "paid" },
        })).json();
        testEventIds.push(vip.reservation.id);
        const vipRecord = await Reservation.findById(vip.reservation.id).lean();
        assert.deepEqual(vipRecord.deposit, { provider: "finik", status: "disabled" });
        assert.equal((await request("/" + vip.reservation.id + "/cancel", "PATCH", null, vip.token)).status, 200);

        // A configurable zone with five adjoining six-seat tables can host up to thirty guests.
        for (let number = 21; number <= 25; number++) {
          assert.equal((await edit({ action: "table", revision: number - 18, number, capacity: 6,
            zone: "terrace", row: 6, column: number - 20, active: true })).status, 200);
        }
        const groupAvailability = async (guests, time = "10:00") => {
          const response = await request("/availability?" + new URLSearchParams({ day, time, guests }));
          assert.equal(response.status, 200);
          return response.json();
        };
        const createGroup = async (count, tables, time = "10:00") => {
          const { tableNumber, ...fields } = body;
          return request("/", "POST", { ...fields, time, guestCount: count, tableNumbers: tables });
        };
        for (const guests of [1, 4, 8, 10, 15, 20, 30]) {
          const { recommendation } = await groupAvailability(guests);
          assert.ok(recommendation.capacity >= guests);
          const response = await createGroup(guests, recommendation.tableNumbers);
          assert.equal(response.status, 201);
          const { reservation, token } = await response.json();
          testEventIds.push(reservation.id);
          assert.deepEqual(reservation.tableNumbers, recommendation.tableNumbers);
          assert.equal(await TableSlot.countDocuments({ reservationId: reservation.id }), 135 * reservation.tableNumbers.length);
          assert.equal((await request("/" + reservation.id + "/cancel", "PATCH", null, token)).status, 200);
          assert.equal(await TableSlot.countDocuments({ reservationId: reservation.id }), 0);
        }
        assert.equal((await createGroup(31, [21, 22, 23, 24, 25])).status, 400);
        assert.equal((await createGroup(10, [21, 23])).status, 409);
        assert.equal((await edit({ action: "link", revision: 8, number: 21, other: 22, enabled: false })).status, 200);
        assert.equal((await createGroup(10, [21, 22])).status, 409);
        assert.equal((await edit({ action: "link", revision: 9, number: 21, other: 22, enabled: true })).status, 200);

        const second = await DiningTable.findOne({ number: 22 }).lean();
        const fixtureSlot = slotsFor(day, "10:00", calendar.settings).slots[0];
        const orphan = await TableSlot.create({
          tableId: second._id, slotStart: fixtureSlot, reservationId: new mongoose.Types.ObjectId(),
        });
        const reservationCount = await Reservation.countDocuments();
        const slotCount = await TableSlot.countDocuments();
        assert.equal((await createGroup(10, [21, 22])).status, 409);
        assert.equal(await Reservation.countDocuments(), reservationCount);
        assert.equal(await TableSlot.countDocuments(), slotCount);
        await TableSlot.deleteOne({ _id: orphan._id });

        const groupAttempts = await Promise.all([createGroup(10, [21, 22]), createGroup(10, [22, 23])]);
        assert.deepEqual(groupAttempts.map(response => response.status).sort(), [201, 409]);
        const group = (await groupAttempts.find(response => response.ok).json()).reservation;
        testEventIds.push(group.id);
        const emptyGroup = await groupAvailability(30);
        assert.ok(!emptyGroup.recommendation);
        assert.ok(emptyGroup.alternatives.length > 0);
        const blocker = await (await createGroup(10, [24, 25])).json();
        testEventIds.push(blocker.reservation.id);
        const moveGroup = () => request("/admin/" + group.id + "/tables", "PATCH", { tableNumbers: [24, 25] }, adminStage);
        assert.equal((await moveGroup()).status, 409);
        assert.deepEqual((await Reservation.findById(group.id)).tableNumbers, group.tableNumbers);
        assert.equal((await request("/" + blocker.reservation.id + "/cancel", "PATCH", null, blocker.token)).status, 200);
        assert.deepEqual((await (await moveGroup()).json()).tableNumbers, [24, 25]);
        assert.equal(await TableSlot.countDocuments({ reservationId: group.id }), 270);
        assert.equal((await groupAvailability(2)).tables.find(item => item.number === 22).state, "free");
        const groupChange = status => request("/admin/" + group.id, "PATCH", { status }, adminStage);
        assert.equal((await groupChange("confirmed")).status, 200);
        assert.deepEqual((await (await checkTicket(group.ticket)).json()).tableNumbers, [24, 25]);
        assert.equal((await groupChange("arrived")).status, 409);
        const groupStart = new Date(Date.now() + 30 * 60_000);
        await Reservation.updateOne({ _id: group.id }, { $set: { startsAt: groupStart, endsAt: new Date(+groupStart + 60_000) } });
        assert.deepEqual((await Promise.all([groupChange("arrived"), groupChange("arrived")])).map(r => r.status), [200, 200]);
        const groupDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bishkek" }).format(groupStart);
        assert.deepEqual((await read("day", groupDay)).tables.filter(item => [24, 25].includes(item.number)).map(item => item.state),
          ["booked", "booked"]);
        assert.deepEqual((await Promise.all([groupChange("completed"), groupChange("completed")])).map(r => r.status), [200, 200]);
        assert.equal(await TableSlot.countDocuments({ reservationId: group.id }), 0);
        assert.deepEqual((await read("day", groupDay)).tables.filter(item => [24, 25].includes(item.number)).map(item => item.state),
          ["free", "free"]);
        for (const kind of ["reservation.arrived", "reservation.completed"]) {
          assert.equal(await telegramAdmin.countDocuments({ entityId: group.id, kind }), 1);
          const event = await telegramAdmin.findOne({ entityId: group.id, kind });
          assert.match(event.text, /24, 25/);
          assert.match(event.text, /terrace/);
        }

        const expiring = await (await createGroup(10, [24, 25])).json();
        testEventIds.push(expiring.reservation.id);
        await Reservation.updateOne({ _id: expiring.reservation.id }, { $set: { holdUntil: new Date(0) } });
        await service.expireReservations({ _id: expiring.reservation.id });
        assert.equal((await Reservation.findById(expiring.reservation.id)).status, "expired");
        assert.equal(await TableSlot.countDocuments({ reservationId: expiring.reservation.id }), 0);
      } finally {
        if (testProduct) await MenuProduct.deleteOne({ _id: testProduct._id });
        await telegramAdmin.deleteMany({ entityId: { $in: testEventIds }, kind: /^reservation\./ });
        for (const [key, value] of [["APP_ENV", oldStage], ["SMART_TELEGRAM_ENABLED", oldSmart], ["CUSTOMER_TELEGRAM_ENABLED", oldCustomer]]) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    });

    const Order = require("../src/models/Order");
    const Product = require("../src/models/Product");
    process.env.APP_ENV = "staging";
    process.env.TELEGRAM_ENABLED = "false";
    process.env.PICKUP_ENABLED = "true";
    process.env.PICKUP_CONTACT_KEY = crypto.randomBytes(32).toString("hex");
    await require("../src/utils/pickup").initializePickup();
    const events = [];
    const socketEvents = [];
    const pickupApp = express();
    const paymentRoutes = require("../src/routes/paymentRoutes");
    pickupApp.use("/payments", paymentRoutes);
    pickupApp.use("/smart-telegram", require("../src/routes/smartTelegramRoutes"));
    pickupApp.use(express.json());
    pickupApp.set("pickupReady", true);
    let orderClock = Date.parse(day + "T12:00:00+06:00");
    pickupApp.set("orderClock", () => orderClock);
    pickupApp.set("io", { to: rooms => ({ emit: (event, payload) => socketEvents.push({ rooms, event, payload }) }) });
    pickupApp.set("notifications", { publish: (kind, order) => events.push({ kind, order }) });
    pickupApp.use("/pickup", require("../src/routes/pickupRoutes"));
    pickupApp.use("/orders", require("../src/routes/orderRoutes"));
    pickupApp.use("/delivery", require("../src/routes/deliveryRoutes"));
    pickupApp.set("deliveryReady", true);
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    server = pickupApp.listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    const pickupBase = "http://127.0.0.1:" + server.address().port;
    const stagingAdmin = signToken({ role: "admin" }, process.env.ADMIN_USERNAME);
    const product = await Product.create({ name: "Synthetic meal", price: 55, discountPrice: 45, category: "Tests" });
    const checkout = { name: body.name, phone: body.phone, paymentStatus: "paid", totalAmount: 1, items: [{ productId: String(product._id), qty: 2, price: 1 }] };
    const key = crypto.randomUUID();
    const call = (path, method = "GET", payload, token, requestKey) => fetch(pickupBase + path, {
      method, headers: {
        "Content-Type": "application/json",
        ...(token && { Authorization: "Bearer " + token }),
        ...(requestKey && { "Idempotency-Key": requestKey }),
      }, body: payload && JSON.stringify(payload),
    });
    const [first, retry] = await Promise.all([
      call("/pickup", "POST", checkout, null, key), call("/pickup", "POST", checkout, null, key),
    ]);
    assert.deepEqual([first.status, retry.status].sort(), [200, 201]);
    const accepted = await first.json();
    const orderId = accepted.order._id;
    assert.equal((await retry.json()).order._id, orderId);
    assert.equal(await Order.countDocuments(), 1);
    assert.equal(accepted.order.tableNumber, undefined);
    assert.equal(accepted.order.scheduledFor, undefined);
    assert.equal(accepted.order.totalAmount, 90);
    assert.equal(accepted.order.paymentStatus, "pending");
    assert.equal(accepted.order.pickupCode, undefined);
    const persisted = await Order.findById(orderId).select("+pickupContact +pickupCode").lean();
    assert.equal(persisted.tableNumber, undefined);
    assert.ok(!persisted.pickupContact.includes(body.phone));
    assert.equal(events.filter(event => event.kind === "order.new").length, 1);
    assert.equal(events[0].order.pickupCode, undefined);
    assert.equal(events[0].order.pickupContact, undefined);
    assert.equal((await call("/pickup", "POST", { ...checkout, name: "Different" }, null, key)).status, 409);
    assert.equal((await call("/pickup/" + orderId + "/contact", "GET", null, accepted.orderToken)).status, 403);
    assert.equal((await (await call("/pickup/" + orderId + "/contact", "GET", null, stagingAdmin)).json()).phone, body.phone);
    const ordersBeforeClosed = await Order.countDocuments();
    orderClock = Date.parse(day + "T23:00:00+06:00");
    const closedPickup = await call("/pickup", "POST", checkout, null, crypto.randomUUID());
    assert.equal(closedPickup.status, 503);
    assert.equal((await closedPickup.json()).code, "restaurant_closed");
    assert.equal((await call("/pickup", "POST", checkout, null, key)).status, 200);
    const closedQr = await call("/orders", "POST", { items: checkout.items, tableNumber: 1 });
    assert.equal(closedQr.status, 503);
    assert.equal((await closedQr.json()).code, "restaurant_closed");
    assert.equal(await Order.countDocuments(), ordersBeforeClosed);

    orderClock = Date.parse(day + "T12:00:00+06:00");
    const updatePath = "/orders/" + orderId + "/status";
    const prepPath = "/orders/" + orderId + "/preparation-time";
    assert.equal((await call(prepPath, "PATCH", { minutes: 20 }, accepted.orderToken)).status, 403);
    assert.equal((await call(prepPath, "PATCH", { minutes: 241 }, stagingAdmin)).status, 400);
    assert.equal((await call(prepPath, "PATCH", { minutes: 20 }, stagingAdmin)).status, 200);
    const estimate = await (await call("/orders/" + orderId, "GET", null, accepted.orderToken)).json();
    assert.equal(estimate.estimatedReadyAt, new Date(orderClock + 20 * 60_000).toISOString());
    orderClock += 5 * 60_000;
    orderClock = Date.parse(day + "T23:05:00+06:00");
    const delay = await (await call(prepPath, "PATCH", { minutes: 32 }, stagingAdmin)).json();
    assert.equal(delay.estimatedPrepMinutes, 32);
    assert.equal(delay.estimatedReadyAt, new Date(orderClock + 32 * 60_000).toISOString());
    const refreshed = await (await call("/orders/" + orderId, "GET", null, accepted.orderToken)).json();
    assert.equal(refreshed.estimatedReadyAt, delay.estimatedReadyAt);
    assert.equal((await call(updatePath, "PATCH", { status: "served" }, stagingAdmin)).status, 409);
    const collect = "/pickup/" + orderId + "/collect";
    assert.equal((await call(collect, "PATCH", { code: persisted.pickupCode }, stagingAdmin)).status, 409);
    for (const status of ["preparing", "ready"]) assert.equal((await call(updatePath, "PATCH", { status }, stagingAdmin)).status, 200);
    assert.equal((await call(prepPath, "PATCH", { minutes: 15 }, stagingAdmin)).status, 409);
    const tracking = await call("/orders/" + orderId, "GET", null, accepted.orderToken);
    assert.equal(tracking.headers.get("Cache-Control"), "no-store");
    const ready = await tracking.json();
    assert.equal(ready.pickupCode, persisted.pickupCode);
    assert.equal((await (await call("/orders/" + orderId, "GET", null, stagingAdmin)).json()).pickupCode, undefined);
    const otherOrder = signToken({ role: "customer" }, "000000000000000000000002");
    assert.equal((await call("/orders/" + orderId, "GET", null, otherOrder)).status, 403);
    assert.equal((await call(collect, "PATCH", { code: ready.pickupCode }, accepted.orderToken)).status, 403);
    const wrongCode = ready.pickupCode === "0000000000" ? "FFFFFFFFFF" : "0000000000";
    const guesses = await Promise.all(Array.from({ length: 5 }, () => call(collect, "PATCH", { code: wrongCode }, stagingAdmin)));
    assert.deepEqual(guesses.map(response => response.status).sort(), [409, 409, 409, 409, 429]);
    const locked = await call(collect, "PATCH", { code: ready.pickupCode }, stagingAdmin);
    assert.equal(locked.status, 429);
    assert.equal(locked.headers.get("Retry-After"), "900");
    await Order.updateOne({ _id: orderId }, { pickupAttemptUntil: new Date(0) });
    const collections = await Promise.all(Array.from({ length: 2 }, () => call(collect, "PATCH", { code: ready.pickupCode }, stagingAdmin)));
    assert.deepEqual(collections.map(response => response.status).sort(), [200, 409]);
    const listing = await (await call("/orders", "GET", null, stagingAdmin)).json();
    assert.equal(listing[0].pickupCode, undefined);
    assert.equal(listing[0].pickupContact, undefined);
    assert.ok(socketEvents.some(event => event.event === "order:new"));
    assert.ok(socketEvents.some(event => event.payload.status === "ready"));
    assert.ok(socketEvents.some(event => event.payload.status === "served"));
    for (const event of socketEvents) {
      if (event.event === "order:estimate-updated") {
        assert.equal(event.rooms, "order:" + orderId);
        assert.deepEqual(event.payload, { orderId });
        continue;
      }
      assert.deepEqual(event.rooms, ["admin", "kitchen"]);
      const serialized = JSON.stringify(event.payload);
      for (const value of ["pickupContact", "pickupCode", "pickupRequestKey", "pickupFingerprint", "pickupAttempts", body.phone, body.name, ready.pickupCode]) {
        assert.ok(!serialized.includes(value));
      }
    }
    assert.equal((await (await call("/orders/" + orderId, "GET", null, accepted.orderToken)).json()).pickupCode, undefined);
    assert.equal((await call("/pickup/" + orderId + "/contact", "GET", null, stagingAdmin)).status, 404);
    orderClock = Date.parse(day + "T12:00:00+06:00");
    const second = await (await call("/pickup", "POST", checkout, null, crypto.randomUUID())).json();
    const secondStored = await Order.findById(second.order._id).select("+pickupCode");
    assert.notEqual(secondStored.pickupCode, persisted.pickupCode);
    const legacyScheduledFor = new Date(orderClock + 60 * 60_000);
    await Order.updateOne({ _id: second.order._id }, { scheduledFor: legacyScheduledFor });
    const legacy = await (await call("/orders/" + second.order._id, "GET", null, second.orderToken)).json();
    assert.equal(legacy.scheduledFor, legacyScheduledFor.toISOString());
    assert.equal(legacy.pickupCode, undefined);
    const legacyUpdate = "/orders/" + second.order._id + "/status";
    for (const status of ["preparing", "ready"]) assert.equal((await call(legacyUpdate, "PATCH", { status }, stagingAdmin)).status, 200);
    assert.equal((await call("/pickup/" + second.order._id + "/collect", "PATCH", { code: secondStored.pickupCode }, stagingAdmin)).status, 200);
    process.env.APP_ENV = "production";
    assert.equal((await call("/pickup/times?day=" + day)).status, 404);
    orderClock = Date.parse(day + "T23:00:00+06:00");
    const productionQr = await call("/orders", "POST", { items: checkout.items, tableNumber: 1 });
    assert.equal(productionQr.status, 201);
    const productionOrder = (await productionQr.json()).order;
    assert.equal((await call("/orders/" + productionOrder._id + "/preparation-time", "PATCH", { minutes: 20 })).status, 404);
    process.env.DELIVERY_ENABLED = "true";
    process.env.DELIVERY_GPS_ENABLED = "true";
    process.env.DELIVERY_CONTACT_KEY = crypto.randomBytes(32).toString("hex");
    assert.equal((await call("/delivery/zone")).status, 404);
    process.env.APP_ENV = "staging";
    await require("../src/utils/delivery").initializeDelivery();
    orderClock = Date.parse(day + "T12:00:00+06:00");

    const zone = await (await call("/delivery/zone")).json();
    assert.equal(zone.demo, true);
    assert.equal(zone.gpsEnabled, true);
    const deliveryInput = { ...checkout, address: "Synthetic test street", house: "1", apartment: "42", floor: "4",
      entrance: "2", comment: "Synthetic courier note", point: zone.center, deliveryFee: 1 };
    const deliveryKey = crypto.randomUUID();
    const attemptsForDelivery = await Promise.all(Array.from({ length: 2 }, () =>
      call("/delivery/orders", "POST", deliveryInput, null, deliveryKey)));
    assert.deepEqual(attemptsForDelivery.map(response => response.status).sort(), [200, 201]);
    const delivery = await attemptsForDelivery[0].json();
    const deliveryId = delivery.order._id;
    assert.equal((await attemptsForDelivery[1].json()).order._id, deliveryId);
    assert.equal(delivery.order.totalAmount, 190);
    assert.equal(delivery.order.deliveryFee, 100);
    assert.equal(delivery.order.paymentStatus, "pending");
    assert.equal(delivery.order.tableNumber, undefined);
    const protectedOrder = await Order.findById(deliveryId).select("+deliveryContact +deliveryCode");
    assert.equal(protectedOrder.deliveryContact.includes(deliveryInput.address), false);
    assert.equal((await call("/delivery/orders/" + deliveryId)).status, 401);
    assert.equal((await call("/delivery/orders/" + deliveryId, "GET", null, otherOrder)).status, 403);

    const password = crypto.randomBytes(18).toString("hex");
    const couriersPath = "/delivery/admin/couriers";
    const profiles = await Promise.all(["courier-a", "courier-b"].map(username =>
      call(couriersPath, "POST", { name: username, username, password }, stagingAdmin).then(response => response.json())));
    const sessions = await Promise.all(profiles.map(({ username }) =>
      call("/delivery/courier/login", "POST", { username, password }).then(response => response.json())));
    assert.ok(sessions.every(session => session.token));
    const assigned = await Promise.all(profiles.map(profile => call("/delivery/admin/orders/" + deliveryId + "/assign", "PATCH",
      { courierId: profile._id, revision: 0 }, stagingAdmin)));
    assert.deepEqual(assigned.map(response => response.status).sort(), [200, 409]);
    const firstIndex = assigned.findIndex(response => response.ok);
    const logisticsPath = "/delivery/admin/orders?dashboard=true&search=" + deliveryId.slice(-8);
    assert.equal((await call(logisticsPath, "GET", null, sessions[firstIndex].token)).status, 403);
    const logistics = await (await call(logisticsPath, "GET", null, stagingAdmin)).json();
    assert.deepEqual(logistics.orders.map(order => order._id), [deliveryId]);
    assert.equal(logistics.orders[0].deliveryContact, undefined);
    assert.equal(logistics.orders[0].deliveryCode, undefined);
    assert.ok(logistics.stats.some(bucket => bucket._id.delivery === "assigned" && bucket._id.courier === profiles[firstIndex]._id));
    const waitingResponse = await call("/delivery/orders", "POST", deliveryInput, null, crypto.randomUUID());
    assert.equal(waitingResponse.status, 201);
    const waiting = await waitingResponse.json();
    assert.notEqual((await Order.findById(waiting.order._id).select("+deliveryCode")).deliveryCode, protectedOrder.deliveryCode);
    const busy = await call("/delivery/admin/orders/" + waiting.order._id + "/assign", "PATCH",
      { courierId: profiles[firstIndex]._id, revision: 0 }, stagingAdmin);
    assert.equal(busy.status, 409);
    assert.equal((await busy.json()).code, "courier_busy");
    const winnerIndex = 1 - firstIndex;
    const reassigned = await call("/delivery/admin/orders/" + deliveryId + "/assign", "PATCH",
      { courierId: profiles[winnerIndex]._id, revision: 1 }, stagingAdmin);
    assert.equal(reassigned.status, 200);
    const assignedCourier = sessions[winnerIndex].token;
    const otherCourier = sessions[firstIndex].token;
    const runnerPath = "/delivery/courier/orders";
    const statusPath = runnerPath + "/" + deliveryId + "/state";
    const gpsPath = runnerPath + "/" + deliveryId + "/gps";
    assert.equal((await (await call(runnerPath, "GET", null, assignedCourier)).json()).orders[0].contact.address, deliveryInput.address);
    assert.equal((await (await call(runnerPath, "GET", null, otherCourier)).json()).orders.length, 0);
    assert.equal((await call(gpsPath, "PATCH", zone.center, assignedCourier)).status, 409);
    assert.equal((await call(statusPath, "PATCH", { state: "picked_up" }, assignedCourier)).status, 409);
    assert.equal((await call(statusPath, "PATCH", { state: "accepted" }, assignedCourier)).status, 200);
    assert.equal((await call(statusPath, "PATCH", { state: "picked_up" }, assignedCourier)).status, 409);
    const kitchen = "/orders/" + deliveryId + "/status";
    for (const status of ["preparing", "ready"]) assert.equal((await call(kitchen, "PATCH", { status }, stagingAdmin)).status, 200);
    for (const state of ["picked_up", "en_route"]) assert.equal((await call(statusPath, "PATCH", { state }, assignedCourier)).status, 200);
    assert.equal((await call(gpsPath, "PATCH", zone.center, otherCourier)).status, 409);
    assert.equal((await call(gpsPath, "PATCH", { lat: 91, lng: 0 }, assignedCourier)).status, 400);
    assert.equal((await call(gpsPath, "PATCH", { lat: 0, lng: 181 }, assignedCourier)).status, 400);
    assert.equal((await call(gpsPath, "PATCH", zone.center, delivery.orderToken)).status, 403);
    const concurrentGps = await Promise.all(Array.from({ length: 2 }, () => call(gpsPath, "PATCH", zone.center, assignedCourier)));
    assert.deepEqual(concurrentGps.map(response => response.status).sort(), [204, 429]);
    assert.equal(concurrentGps.find(response => response.status === 429).headers.get("Retry-After"), "4");
    const { identity } = require("../src/utils/notificationPolicy");
    assert.throws(() => identity(assignedCourier));
    assert.deepEqual(identity(otherOrder).audiences, ["order:000000000000000000000002"]);
    assert.deepEqual(identity(delivery.orderToken).audiences, ["order:" + deliveryId]);
    const trackingResult = await (await call("/delivery/orders/" + deliveryId, "GET", null, delivery.orderToken)).json();
    assert.equal(trackingResult.tracking.lat, zone.center.lat);
    const mapPath = "/delivery/orders/" + deliveryId + "/live-map";
    const courierMapPath = runnerPath + "/" + deliveryId + "/live-map";
    const adminMapPath = "/delivery/admin/orders/" + deliveryId + "/live-map";
    assert.equal((await call(mapPath)).status, 401);
    assert.equal((await call(mapPath, "GET", null, otherOrder)).status, 403);
    assert.equal((await call(courierMapPath, "GET", null, otherCourier)).status, 404);
    assert.equal((await call(adminMapPath, "GET", null, assignedCourier)).status, 403);
    for (const [path, bearer] of [[mapPath, delivery.orderToken], [courierMapPath, assignedCourier], [adminMapPath, stagingAdmin]]) {
      const map = await call(path, "GET", null, bearer);
      assert.equal(map.status, 200);
      assert.equal(map.headers.get("cache-control"), "no-store");
      const snapshot = await map.json();
      assert.equal(snapshot.tracking.lat, zone.center.lat);
      assert.ok(Date.parse(snapshot.observedAt) >= Date.parse(snapshot.tracking.updatedAt));
      assert.equal(snapshot.destination.lat, deliveryInput.point.lat);
      assert.equal(snapshot.route, null);
      assert.equal(snapshot.contact, undefined);
      assert.equal(snapshot.deliveryCode, undefined);
    }
    const courierDashboardPath = runnerPath + "?view=dashboard";
    const dashboard = await (await call(courierDashboardPath, "GET", null, assignedCourier)).json();
    assert.equal(dashboard.activeCount, 1);
    assert.equal(dashboard.orders[0]._id, deliveryId);
    assert.equal(dashboard.orders[0].tracking.lat, zone.center.lat);
    assert.equal(dashboard.orders[0].contact.floor, "4");
    assert.equal(dashboard.orders[0].contact.point, undefined);
    assert.equal(dashboard.orders[0].deliveryCode, undefined);
    assert.equal((await (await call(courierDashboardPath, "GET", null, otherCourier)).json()).orders.length, 0);
    assert.equal((await call(courierDashboardPath, "GET", null, delivery.orderToken)).status, 403);
    const liveDashboard = await (await call(logisticsPath, "GET", null, stagingAdmin)).json();
    const liveDelivery = liveDashboard.live.find(row => row._id === deliveryId);
    assert.equal(liveDelivery.tracking.lat, zone.center.lat);
    assert.equal(liveDelivery.tracking.lng, zone.center.lng);
    assert.equal(liveDelivery.deliveryContact, undefined);
    assert.equal(liveDelivery.deliveryCode, undefined);
    assert.equal(trackingResult.deliveryCode, protectedOrder.deliveryCode);
    const adminResult = await (await call("/delivery/orders/" + deliveryId, "GET", null, stagingAdmin)).json();
    assert.equal(adminResult.deliveryCode, undefined);
    assert.equal(adminResult.deliveryContact, undefined);
    const gpsEvent = socketEvents.find(event => event.event === "delivery:gps");
    assert.deepEqual(gpsEvent, { rooms: ["admin", "order:" + deliveryId], event: "delivery:gps", payload: { orderId: deliveryId } });
    assert.ok(!JSON.stringify(socketEvents).includes(deliveryInput.address));
    assert.ok(!JSON.stringify(socketEvents).includes(protectedOrder.deliveryCode));

    const wrong = trackingResult.deliveryCode === "000000000000" ? "FFFFFFFFFFFF" : "000000000000";
    const rejectedCodes = await Promise.all(Array.from({ length: 5 }, () =>
      call(statusPath, "PATCH", { state: "delivered", code: wrong }, assignedCourier)));
    assert.deepEqual(rejectedCodes.map(response => response.status).sort(), [409, 409, 409, 409, 429]);
    for (const response of rejectedCodes.filter(response => response.status === 409)) {
      assert.equal((await response.json()).code, "invalid_code");
    }
    assert.equal((await call(statusPath, "PATCH", { state: "delivered", code: trackingResult.deliveryCode }, assignedCourier)).status, 429);
    await Order.updateOne({ _id: deliveryId }, { deliveryCodeAttemptUntil: new Date(0) });
    const published = [];
    const deliveryNotifications = t.mock.method(require("../src/utils/smartTelegram"), "publish", async kind => { published.push(kind); });
    let delivered;
    try {
      delivered = await Promise.all(Array.from({ length: 2 }, () =>
        call(statusPath, "PATCH", { state: "delivered", code: trackingResult.deliveryCode }, assignedCourier)));
    } finally { deliveryNotifications.mock.restore(); }
    assert.deepEqual(published, ["courier.delivered"]);
    assert.deepEqual(delivered.map(response => response.status).sort(), [200, 409]);
    assert.equal((await call(gpsPath, "PATCH", zone.center, assignedCourier)).status, 409);
    const terminalOrder = await (await call("/delivery/orders/" + deliveryId, "GET", null, delivery.orderToken)).json();
    assert.equal(terminalOrder.tracking, undefined);
    assert.equal((await call(mapPath, "GET", null, delivery.orderToken)).status, 404);
    assert.equal((await call(courierMapPath, "GET", null, assignedCourier)).status, 404);
    assert.equal((await call(adminMapPath, "GET", null, stagingAdmin)).status, 404);
    assert.equal(terminalOrder.deliveryCode, undefined);
    const history = await (await call(runnerPath, "GET", null, assignedCourier)).json();
    assert.equal(history.delivered, 1);
    assert.equal(history.orders[0].contact, undefined);
    const deliveriesToday = await (await call(courierDashboardPath, "GET", null, assignedCourier)).json();
    assert.equal(deliveriesToday.todayDelivered, 1);
    assert.equal(deliveriesToday.activeCount, 0);
    const historyPath = runnerPath + "?view=history&days=1&state=delivered&search=" + deliveryId.slice(-8);
    const personalHistory = await (await call(historyPath, "GET", null, assignedCourier)).json();
    assert.deepEqual(personalHistory.orders.map(order => order._id), [deliveryId]);
    assert.equal(personalHistory.orders[0].contact, undefined);
    assert.equal(personalHistory.orders[0].tracking, undefined);
    assert.equal(personalHistory.orders[0].deliveryCode, undefined);
    assert.deepEqual((await (await call(historyPath, "GET", null, otherCourier)).json()).orders, []);
    assert.equal((await call(runnerPath + "?view=history&days=90", "GET", null, assignedCourier)).status, 400);
    const cancelledId = waiting.order._id;
    assert.equal((await call("/delivery/admin/orders/" + cancelledId + "/assign", "PATCH",
      { courierId: profiles[firstIndex]._id, revision: 0 }, stagingAdmin)).status, 200);
    const cancelledState = runnerPath + "/" + cancelledId + "/state";
    const cancelledGps = runnerPath + "/" + cancelledId + "/gps";
    assert.equal((await call(cancelledState, "PATCH", { state: "accepted" }, otherCourier)).status, 200);
    for (const status of ["preparing", "ready"]) {
      assert.equal((await call("/orders/" + cancelledId + "/status", "PATCH", { status }, stagingAdmin)).status, 200);
    }
    for (const state of ["picked_up", "en_route"]) assert.equal((await call(cancelledState, "PATCH", { state }, otherCourier)).status, 200);
    assert.equal((await call(cancelledGps, "PATCH", zone.center, otherCourier)).status, 204);
    assert.equal((await call("/delivery/orders/" + cancelledId + "/cancel", "PATCH", null, stagingAdmin)).status, 200);
    assert.equal((await call(cancelledGps, "PATCH", zone.center, otherCourier)).status, 409);
    const afterCancel = await (await call("/delivery/orders/" + cancelledId, "GET", null, waiting.orderToken)).json();
    assert.equal(afterCancel.tracking, undefined);
    assert.equal(afterCancel.destination, undefined);
    const cleared = await Order.findById(cancelledId).select("+deliveryGps +deliveryContact");
    assert.equal(cleared.deliveryGps, undefined);
    assert.equal(cleared.deliveryContact, undefined);
    const revised = { name: "Synthetic Courier", username: "courier01", password: crypto.randomBytes(18).toString("hex") };
    assert.equal((await call(couriersPath + "/" + profiles[firstIndex]._id, "PUT", revised, stagingAdmin)).status, 200);
    assert.equal((await call(runnerPath, "GET", null, otherCourier)).status, 403);
    const loginPath = "/delivery/courier/login";
    const updatedPath = couriersPath + "/" + profiles[firstIndex]._id;
    const revisedSession = await (await call(loginPath, "POST", revised)).json();
    const replacement = crypto.randomBytes(18).toString("hex");
    assert.equal((await call(updatedPath + "/password", "PATCH", { password: replacement }, revisedSession.token)).status, 403);
    assert.equal((await call(updatedPath + "/password", "PATCH", { password: "" }, stagingAdmin)).status, 400);
    assert.equal((await call(updatedPath + "/password", "PATCH", { password: replacement }, stagingAdmin)).status, 204);
    assert.equal((await call(runnerPath, "GET", null, revisedSession.token)).status, 403);
    assert.equal((await call(loginPath, "POST", revised)).status, 401);
    const credentials = { username: revised.username, password: replacement };
    const newLogin = await call(loginPath, "POST", credentials);
    assert.equal(newLogin.status, 200);
    const { token: newToken } = await newLogin.json();

    assert.equal((await call(updatedPath, "DELETE", null, stagingAdmin)).status, 204);
    assert.equal((await call(loginPath, "POST", credentials)).status, 401);
    const nextResponse = await call("/delivery/orders", "POST", deliveryInput, null, crypto.randomUUID());
    assert.equal(nextResponse.status, 201);
    const { order: nextOrder } = await nextResponse.json();
    const assignPath = "/delivery/admin/orders/" + nextOrder._id + "/assign";
    const assignment = { courierId: profiles[firstIndex]._id, revision: nextOrder.deliveryRevision };
    const listAssignable = async () => (await (await call(couriersPath, "GET", null, stagingAdmin)).json())
      .filter(courier => courier.active);
    assert.ok(!(await listAssignable()).some(courier => courier.username === "courier01"));
    const blockedAssignment = await call(assignPath, "PATCH", assignment, stagingAdmin);
    assert.equal(blockedAssignment.status, 409);
    assert.equal((await blockedAssignment.json()).code, "courier_unavailable");
    const edited = await (await call(updatedPath, "PUT", { name: "Renamed Courier", username: revised.username }, stagingAdmin)).json();
    assert.equal(edited._id, profiles[firstIndex]._id);
    assert.equal(edited.active, false);
    assert.equal(edited.passwordHash, undefined);
    assert.equal((await call(updatedPath + "/activate", "POST", null, newToken)).status, 403);
    assert.equal((await call(updatedPath + "/activate", "POST", null, stagingAdmin)).status, 204);
    assert.equal((await call(runnerPath, "GET", null, newToken)).status, 403);
    const reactivatedLogin = await call(loginPath, "POST", credentials);
    assert.equal(reactivatedLogin.status, 200);
    const reactivated = await reactivatedLogin.json();
    assert.equal(reactivated.name, edited.name);
    const courierHistory = await (await call(runnerPath, "GET", null, reactivated.token)).json();
    assert.ok(courierHistory.orders.some(order => order._id === cancelledId && order.deliveryState === "cancelled"));
    const assignable = (await listAssignable()).find(courier => courier.username === "courier01");
    assert.equal(assignable._id, profiles[firstIndex]._id);
    assert.equal(assignable.busy, false);
    const nextAssignment = await call(assignPath, "PATCH", assignment, stagingAdmin);
    assert.equal(nextAssignment.status, 200);
    assert.equal((await nextAssignment.json()).courierId, assignable._id);
    const currentOrders = await (await call(runnerPath, "GET", null, reactivated.token)).json();
    assert.ok(currentOrders.orders.some(order => order._id === nextOrder._id && order.deliveryState === "assigned"));
    assert.equal((await call(couriersPath + "/" + profiles[winnerIndex]._id, "DELETE", null, stagingAdmin)).status, 204);
    assert.equal((await call(runnerPath, "GET", null, assignedCourier)).status, 403);

    await t.test("SMART PAYMENT authenticates settlement and keeps one payment per order", async () => {
      assert.equal((await call("/payments/admin", "GET", null, stagingAdmin)).status, 404);
      process.env.SMART_PAYMENT_ENABLED = "true";
      const webhookKey = crypto.randomBytes(32);
      process.env.SMART_PAYMENT_DEMO_WEBHOOK_SECRET = webhookKey.toString("hex");
      await paymentRoutes.initializePayments();
      pickupApp.set("paymentsReady", true);
      const qrKey = crypto.randomUUID();
      const qrInput = { ...checkout, tableNumber: 1, paymentProvider: "cash" };
      const pickupInput = { ...checkout, paymentProvider: "mbank" };
      const deliveryPaymentInput = { ...deliveryInput, paymentProvider: "bank_qr" };
      const newlyCreated = await Promise.all([
        call("/orders", "POST", qrInput, null, qrKey),
        call("/pickup", "POST", pickupInput, null, crypto.randomUUID()),
        call("/delivery/orders", "POST", deliveryPaymentInput, null, crypto.randomUUID()),
        call("/orders", "POST", qrInput, null, qrKey),
      ]);
      assert.deepEqual([newlyCreated[0].status, newlyCreated[3].status].sort(), [200, 201]);
      assert.deepEqual(newlyCreated.slice(1, 3).map(response => response.status), [201, 201]);
      const receipts = await Promise.all(newlyCreated.slice(0, 3).map(response => response.json()));
      assert.equal((await newlyCreated[3].json()).order._id, receipts[0].order._id);
      assert.ok(receipts.every(receipt => receipt.order.payment === undefined && receipt.order.paymentStatus === "pending"));
      const [qr, pickupPayment, deliveryPayment] = receipts;
      const availableCourier = profiles[winnerIndex];
      assert.equal((await call(couriersPath + "/" + availableCourier._id + "/activate", "POST", null, stagingAdmin)).status, 204);
      const availableLogin = await call(loginPath, "POST", { username: availableCourier.username, password });
      assert.equal(availableLogin.status, 200);
      const availableToken = (await availableLogin.json()).token;
      const assignUnpaid = "/delivery/admin/orders/" + deliveryPayment.order._id + "/assign";
      const target = { courierId: profiles[winnerIndex]._id, revision: 0 };
      assert.equal((await call(assignUnpaid, "PATCH", target, stagingAdmin)).status, 409);
      const pendingDelivery = await Order.findById(deliveryPayment.order._id);
      assert.equal(pendingDelivery.deliveryState, "unassigned");
      assert.equal(pendingDelivery.deliveryRevision, 0);
      // An order already assigned before the safeguard must still pass the payment check on transition.
      await Order.updateOne({ _id: pendingDelivery._id }, { $set: {
        courierId: profiles[winnerIndex]._id, deliveryState: "assigned", deliveryActive: true,
      } });
      const advanceUnpaid = runnerPath + "/" + pendingDelivery._id + "/state";
      assert.equal((await call(advanceUnpaid, "PATCH", { state: "accepted" }, availableToken)).status, 409);
      assert.equal((await Order.findById(pendingDelivery._id)).deliveryState, "assigned");
      await Order.updateOne({ _id: pendingDelivery._id }, {
        $set: { deliveryState: "unassigned", deliveryActive: false }, $unset: { courierId: 1 },
      });
      const retryQr = await call("/orders", "POST", qrInput, null, qrKey);
      assert.equal(retryQr.status, 200);
      assert.equal((await retryQr.json()).order._id, qr.order._id);
      assert.equal((await call("/orders", "POST", { ...qrInput, tableNumber: 2 }, null, qrKey)).status, 409);
      assert.equal((await call("/orders", "POST", { ...qrInput, paymentProvider: "mbank" }, null, qrKey)).status, 409);
      for (const [path, input] of [["/orders", qrInput], ["/pickup", pickupInput], ["/delivery/orders", deliveryPaymentInput]]) {
        const denied = await call(path, "POST", { ...input, paymentProvider: "o_dengi" }, null, crypto.randomUUID());
        assert.equal(denied.status, 400);
        assert.equal((await denied.json()).code, "invalid_payment_provider");
      }
      const paymentPath = receipt => "/payments/orders/" + receipt.order._id;
      const readPayment = async receipt => {
        const response = await call(paymentPath(receipt), "GET", null, receipt.orderToken);
        assert.equal(response.status, 200);
        return response.json();
      };
      const payments = await Promise.all(receipts.map(readPayment));
      assert.deepEqual(payments.map(item => item.amount), [9000, 9000, 19000]);
      assert.deepEqual(payments.map(item => item.channel), ["qr", "pickup", "delivery"]);
      assert.deepEqual(payments.map(item => item.provider), ["cash", "mbank", "bank_qr"]);
      assert.deepEqual(payments.map(item => item.demo), [false, true, true]);
      assert.ok(payments.slice(1).every(item => Date.parse(item.expiresAt) > Date.now()));
      assert.equal(new Set(payments.map(item => item.id)).size, 3);
      assert.ok(payments.every(item => item.status === "pending" && item.history === undefined));
      assert.equal((await call(paymentPath(qr), "GET", null, pickupPayment.orderToken)).status, 403);
      const cashPath = "/payments/admin/" + qr.order._id + "/cash";
      assert.equal((await call(cashPath, "POST", null, qr.orderToken)).status, 403);
      const confirmations = await Promise.all([1, 2].map(() => call(cashPath, "POST", { amount: 1 }, stagingAdmin)));
      assert.deepEqual(confirmations.map(response => response.status), [200, 200]);
      assert.equal((await readPayment(qr)).status, "paid");
      assert.equal((await call("/orders/" + qr.order._id + "/cancel", "PATCH", null, qr.orderToken)).status, 200);
      const cancelledPaid = await readPayment(qr);
      assert.equal(cancelledPaid.orderCancelled, true);
      assert.equal(cancelledPaid.status, "paid");

      const providerPath = paymentPath(pickupPayment) + "/provider";
      const selection = { provider: "mbank", amount: 1, status: "paid" };
      assert.equal((await call(providerPath, "PUT", selection, pickupPayment.orderToken)).status, 200);
      assert.equal((await call(providerPath, "PUT", { provider: "cash" }, pickupPayment.orderToken)).status, 409);
      const demo = await readPayment(pickupPayment);
      assert.equal(demo.demo, true);
      assert.equal(demo.status, "pending");
      assert.equal(demo.amount, 9000);
      assert.equal((await call(paymentPath(deliveryPayment) + "/provider", "PUT", { provider: "o_dengi" }, deliveryPayment.orderToken)).status, 400);
      assert.equal((await call("/payments/admin/" + deliveryPayment.order._id + "/cash", "POST", null, stagingAdmin)).status, 409);

      function webhook(provider, payload, { signed = true, age = 0 } = {}) {
        const raw = JSON.stringify(payload);
        const timestamp = String(Math.floor(Date.now() / 1000) - age);
        const signature = signed
          ? crypto.createHmac("sha256", webhookKey).update(provider + "." + timestamp + "." + raw).digest("hex")
          : "0".repeat(64);
        return fetch(pickupBase + "/payments/demo/webhook/" + provider, {
          method: "POST", body: raw, headers: {
            "Content-Type": "application/json", "X-Payment-Timestamp": timestamp, "X-Payment-Signature": signature,
          },
        });
      }
      const paid = { paymentId: demo.id, amount: demo.amount, currency: "KGS", status: "paid", eventId: crypto.randomUUID() };
      assert.equal((await webhook("mbank", paid, { signed: false })).status, 401);
      assert.equal((await webhook("mbank", paid, { age: 301 })).status, 401);
      assert.equal((await webhook("mbank", { ...paid, amount: demo.amount + 1 })).status, 409);
      assert.equal((await webhook("mbank", { ...paid, currency: "USD" })).status, 401);
      assert.equal((await readPayment(pickupPayment)).status, "pending");
      assert.equal((await webhook("o_dengi", paid)).status, 409);
      const duplicate = await Promise.all([webhook("mbank", paid), webhook("mbank", paid)]);
      assert.deepEqual(duplicate.map(response => response.status), [204, 204]);
      assert.equal((await webhook("mbank", { ...paid, eventId: crypto.randomUUID() })).status, 409);
      const settledDemo = await readPayment(pickupPayment);
      assert.equal(settledDemo.status, "paid");
      assert.equal(settledDemo.demo, true);
      const legacyPickup = await (await call("/orders/" + pickupPayment.order._id, "GET", null, pickupPayment.orderToken)).json();
      assert.equal(legacyPickup.paymentStatus, "pending");
      assert.equal((await call("/orders/" + pickupPayment.order._id + "/cancel", "PATCH", null, pickupPayment.orderToken)).status, 200);
      const cancelledDemo = await readPayment(pickupPayment);
      assert.equal(cancelledDemo.orderCancelled, true);
      assert.equal(cancelledDemo.status, "paid");
      assert.equal(cancelledDemo.demo, true);
      const otherEvent = { ...paid, paymentId: payments[2].id, amount: payments[2].amount, status: "failed" };
      assert.equal((await webhook("bank_qr", otherEvent)).status, 409);
      assert.equal((await webhook("bank_qr", { ...otherEvent, eventId: crypto.randomUUID() })).status, 204);
      assert.equal((await readPayment(deliveryPayment)).status, "failed");
      assert.equal((await call(assignUnpaid, "PATCH", target, stagingAdmin)).status, 409);
      assert.equal((await webhook("mbank", { ...paid, status: "refunded", eventId: crypto.randomUUID() })).status, 204);
      assert.equal((await readPayment(pickupPayment)).status, "refunded");
      assert.equal((await webhook("mbank", paid)).status, 204);

      const cancelledQr = await (await call("/orders", "POST", { ...checkout, tableNumber: 1 })).json();
      assert.equal((await call("/orders/" + cancelledQr.order._id + "/cancel", "PATCH", null, cancelledQr.orderToken)).status, 200);
      assert.equal((await readPayment(cancelledQr)).status, "cancelled");
      assert.equal((await call("/payments/admin/" + cancelledQr.order._id + "/cash", "POST", null, stagingAdmin)).status, 409);

      const expiredQr = await (await call("/orders", "POST", { ...checkout, tableNumber: 1 })).json();
      assert.equal((await call(paymentPath(expiredQr) + "/provider", "PUT", { provider: "bank_qr" }, expiredQr.orderToken)).status, 200);
      await Order.updateOne({ _id: expiredQr.order._id }, { $set: { "payment.expiresAt": new Date(Date.now() - 1) } });
      const expired = await readPayment(expiredQr);
      assert.equal(expired.status, "expired");
      assert.equal((await webhook("bank_qr", { ...paid, paymentId: expired.id, amount: expired.amount, eventId: crypto.randomUUID() })).status, 409);

      assert.equal((await call("/payments/admin", "GET", null, qr.orderToken)).status, 403);
      const dashboard = await (await call("/payments/admin", "GET", null, stagingAdmin)).json();
      assert.equal(dashboard.payments.find(payment => payment.id === payments[0].id).history.length, 1);
      assert.equal(dashboard.payments.find(payment => payment.id === demo.id).history.length, 2);
      assert.deepEqual(dashboard.totals.map(entry => entry._id.status).sort(), ["cancelled", "expired", "failed", "paid", "refunded"]);

      const historical = await Order.create({
        tableNumber: 1, items: [{ productId: product._id, name: product.name, qty: 1, price: 45 }],
        totalAmount: 45, paymentMethod: "online",
        payment: require("../src/utils/paymentPolicy").newPayment(45, "o_dengi"),
      });
      const historicalReceipt = { order: historical, orderToken: signToken({ role: "customer" }, historical._id) };
      const oldPayment = await readPayment(historicalReceipt);
      assert.equal(oldPayment.provider, "o_dengi");
      assert.equal((await webhook("o_dengi", { ...paid, paymentId: oldPayment.id, amount: oldPayment.amount, eventId: crypto.randomUUID() })).status, 204);
      assert.equal((await readPayment(historicalReceipt)).status, "paid");
      const updatedDashboard = await (await call("/payments/admin", "GET", null, stagingAdmin)).json();
      const oldEntry = updatedDashboard.payments.find(payment => payment.id === oldPayment.id);
      assert.equal(oldEntry.provider, "o_dengi");
      assert.equal(oldEntry.history.length, 1);
      assert.ok(updatedDashboard.totals.some(entry => entry._id.provider === "o_dengi" && entry.amount === 4500));

      process.env.APP_ENV = "production";
      try { assert.equal((await call("/payments/admin", "GET", null, stagingAdmin)).status, 404); }
      finally { process.env.APP_ENV = "staging"; }
    });

    await t.test("DEMO QR supports cross-device use, expires and settles exactly once", async () => {
      const qrApi = (token, method = "GET", payload) => fetch(pickupBase + "/payments/demo/qr", {
        method, headers: { "Authorization": "Bearer " + token, "Content-Type": "application/json" },
        body: payload && JSON.stringify(payload),
      });
      const baseline = await (await call("/orders/dashboard/stats", "GET", null, stagingAdmin)).json();
      const create = async provider => {
        const response = await call("/orders", "POST", { ...checkout, tableNumber: 1, paymentProvider: provider });
        assert.equal(response.status, 201);
        const receipt = await response.json();
        const path = "/payments/orders/" + receipt.order._id;
        assert.equal((await call(path)).status, 401);
        const read = async () => (await call(path, "GET", null, receipt.orderToken)).json();
        return { receipt, read };
      };
      const mbank = await create("mbank");
      const bankQr = await create("bank_qr");
      const [a, b] = await Promise.all([mbank.read(), bankQr.read()]);
      assert.notEqual(a.qrToken, b.qrToken);
      assert.equal((await mbank.read()).qrToken, a.qrToken);
      assert.ok(!a.qrToken.includes(process.env.SMART_PAYMENT_DEMO_WEBHOOK_SECRET));
      assert.equal((await qrApi(a.qrToken + "A")).status, 401);
      assert.equal((await qrApi(b.id + "." + a.qrToken.split(".")[1])).status, 401);
      const scan = await qrApi(a.qrToken);
      assert.equal(scan.status, 200);
      assert.equal(scan.headers.get("cache-control"), "no-store");
      assert.deepEqual(await scan.json(), { id: a.id, amount: 9000, currency: "KGS", provider: "mbank", demo: true, status: "pending" });
      assert.equal((await mbank.read()).status, "pending");

      const attempts = await Promise.all([
        qrApi(a.qrToken, "POST", { amount: 1, status: "refunded" }), qrApi(a.qrToken, "POST"),
      ]);
      assert.deepEqual(attempts.map(item => item.status).sort(), [200, 410]);
      assert.equal((await attempts.find(item => item.ok).json()).status, "paid");
      assert.equal((await qrApi(a.qrToken)).status, 410);
      assert.equal((await qrApi(a.qrToken, "POST")).status, 410);
      const settled = await mbank.read();
      assert.equal(settled.amount, 9000);
      assert.equal(settled.status, "paid");
      assert.equal(settled.qrToken, undefined);
      assert.equal((await bankQr.read()).status, "pending");
      const saved = await Order.findById(mbank.receipt.order._id);
      assert.equal(saved.payment.history.length, 1);
      assert.equal(saved.payment.history[0].source, "demo_qr");
      assert.equal(saved.paymentStatus, "pending");
      assert.equal(saved.toJSON().paymentDemo, true);
      const after = await (await call("/orders/dashboard/stats", "GET", null, stagingAdmin)).json();
      assert.equal(after.todayRevenue, baseline.todayRevenue);

      await Order.updateOne({ _id: bankQr.receipt.order._id }, { $set: { "payment.expiresAt": new Date(Date.now() - 1) } });
      const expiredOrder = await Order.findById(bankQr.receipt.order._id);
      const expiredToken = require("../src/utils/demoPaymentQr").issue(expiredOrder.payment, process.env.JWT_SECRET);
      assert.equal((await qrApi(expiredToken, "POST")).status, 410);
      assert.equal((await bankQr.read()).qrToken, undefined);
      const cash = await create("cash");
      assert.equal((await cash.read()).qrToken, undefined);
    });

    await t.test("TELEGRAM SMART BOT persists orders and safely retries definite rejection", async () => {
      const telegram = require("../src/utils/smartTelegram");
      const { smartTelegramConfig } = require("../src/config/integrations");
      const originalFetch = global.fetch;
      const env = {
        SMART_TELEGRAM_ENABLED: "true",
        CLIENT_URL: "https://smart-staging.example.invalid",
        SMART_TELEGRAM_BOT_TOKEN: "12345:synthetic",
        SMART_TELEGRAM_CHAT_ID: "-10000001",
        SMART_TELEGRAM_PRODUCTION_BOT_ID: "54321",
        SMART_TELEGRAM_PRODUCTION_CHAT_ID: "-10000002",
      };
      Object.assign(process.env, env);
      const sent = [];
      let outcome = "unknown";
      try {
        global.fetch = async (url, options) => {
          if (url.startsWith(pickupBase + "/")) return originalFetch(url, options);
          assert.equal(url, "https://api.telegram.org/bot" + env.SMART_TELEGRAM_BOT_TOKEN + "/sendMessage");
          assert.equal(options.redirect, "error");
          sent.push(JSON.parse(options.body));
          if (outcome === "unknown") throw Error("Telegram unavailable");
          if (outcome === "rate_limited") return Response.json({ ok: false, error_code: 429, parameters: { retry_after: 120 } }, { status: 429 });
          if (outcome === "rejected") return Response.json({ ok: false, error_code: 403 }, { status: 403 });
          return Response.json({ ok: true });
        };

        assert.equal(smartTelegramConfig({ ...process.env, SMART_TELEGRAM_PRODUCTION_BOT_ID: "012345" }), null);
        assert.equal(smartTelegramConfig({ ...process.env, SMART_TELEGRAM_PRODUCTION_CHAT_ID: "-010000001" }), null);
        assert.equal(smartTelegramConfig({ ...process.env, TELEGRAM_BOT_TOKEN: "12345:another-token" }), null);

        const created = await call("/orders", "POST", { ...checkout, tableNumber: 1, paymentProvider: "mbank", comment: "PRIVATE_COMMENT" });
        assert.equal(created.status, 201);
        const receipt = await created.json();
        const id = receipt.order._id;
        const entity = {
          _id: id, channel: "delivery", status: "served", tableNumber: 12,
          name: "PRIVATE_NAME", phone: "PRIVATE_PHONE", address: "PRIVATE_ADDRESS",
          deliveryCode: "PRIVATE_CODE", comment: "PRIVATE_COMMENT",
          payment: { provider: "mbank", amount: 9000, status: "pending" },
        };
        // The route queues its own event, and duplicate attempts share the same durable key.
        await Promise.all([telegram.publish("order.new", entity), telegram.publish("order.new", entity)]);
        await Promise.all([telegram.processQueue(), telegram.processQueue()]);
        await telegram.processQueue();
        assert.equal(sent.length, 1);
        assert.match(sent[0].text, /^<b>\[STAGING\] SMART CAFÉ<\/b>/);
        assert.doesNotMatch(sent[0].text, /PRIVATE/);
        assert.ok(sent[0].text.includes("Заказ №" + id.slice(-8).toUpperCase()));
        assert.match(sent[0].text, /Акыркы төлөм суммасы: <b>90,00 сом<\/b>/);
        assert.match(sent[0].text, /Төлөм ыкмасы: <b>MBANK · DEMO<\/b>\nТөлөм статусу: <b>Күтүүдө<\/b>/);
        assert.match(sent[0].text, /Бишкек убактысы: \d{2}\.\d{2}\.\d{4} \| \d{2}:\d{2}/);
        assert.match(sent[0].text, /Тамактар<\/b>\n• .+ × 2 · 45,00 сом \/ даана/);
        assert.equal(sent[0].chat_id, env.SMART_TELEGRAM_CHAT_ID);
        assert.equal(sent[0].parse_mode, "HTML");
        assert.deepEqual(sent[0].reply_markup.inline_keyboard.flat().map(button => button.url),
          [env.CLIENT_URL + "/admin/orders", env.CLIENT_URL + "/admin/payments"]);
        assert.ok(await Order.exists({ _id: id }));
        assert.equal((await call("/orders/" + id, "GET", null, receipt.orderToken)).status, 200);

        const queue = mongoose.connection.collection("smartTelegramEvents");
        const throttle = mongoose.connection.collection("smartTelegramThrottle");
        const adminPath = "/smart-telegram/admin";
        assert.equal((await call(adminPath)).status, 401);
        assert.equal((await call(adminPath, "GET", null, receipt.orderToken)).status, 403);
        const list = async path => {
          const report = await call(path, "GET", null, stagingAdmin);
          assert.equal(report.status, 200);
          assert.equal(report.headers.get("cache-control"), "no-store");
          return (await report.json()).notifications;
        };
        const [unknown] = await list(adminPath + "?issues=true");
        assert.equal(unknown.state, "unknown");
        assert.equal(unknown.attempts, 1);
        assert.equal(unknown.text, undefined);
        assert.equal((await list(adminPath + "?preview=true&state=unknown"))[0].preview, undefined);
        assert.equal((await call(adminPath + "?preview=true", "GET", null, receipt.orderToken)).status, 403);
        assert.equal(unknown.chat_id, undefined);
        assert.equal(unknown.lease, undefined);
        const report = await (await call(adminPath + "?kind=order.new&state=unknown", "GET", null, stagingAdmin)).json();
        assert.deepEqual(report.notifications.map(row => row._id), [unknown._id]);
        assert.ok(report.totals.some(bucket => bucket._id === "unknown" && bucket.count >= 1 && bucket.attempts >= 1));
        assert.deepEqual(await list(adminPath + "?from=2000-01-01&to=2000-01-01"), []);
        assert.equal((await call(adminPath + "?from=2025-02-30", "GET", null, stagingAdmin)).status, 400);
        const longEvent = telegram.message("order.new", {
          ...entity, items: Array.from({ length: 40 }, () => ({ name: "\n" + "🍜".repeat(100), qty: 2 })),
        });
        assert.ok(longEvent.text.length < 4096);
        assert.match(longEvent.text, / × 2\n…\n━+/);

        outcome = "rate_limited";
        await Promise.all([telegram.publish("courier.delivered", entity), telegram.publish("courier.delivered", entity)]);
        await telegram.processQueue();
        const retry = (await list(adminPath + "?issues=true")).find(event => event.kind === "courier.delivered");
        assert.equal(retry.state, "retrying");
        assert.equal(retry.attempts, 1);
        assert.ok(Date.parse(retry.nextAttemptAt) > Date.now() + 100_000);
        await telegram.processQueue();
        assert.equal(sent.length, 2);
        await queue.updateOne({ _id: retry._id }, { $set: { nextAttemptAt: new Date(0) } });
        await throttle.updateOne({ _id: env.SMART_TELEGRAM_CHAT_ID }, { $set: { blockedUntil: new Date(0) } });
        outcome = "sent";
        await Promise.all([telegram.processQueue(), telegram.processQueue()]);
        assert.equal(sent.length, 3);
        const delivered = (await list(adminPath)).find(event => event.kind === retry.kind);
        assert.equal(delivered.state, "sent");
        assert.equal(delivered.attempts, 2);
        assert.equal((await list(adminPath + "?issues=true")).some(event => event._id === retry._id), false);

        outcome = "rejected";
        await telegram.publish("courier.en_route", entity);
        await telegram.processQueue();
        await telegram.processQueue();
        assert.equal(sent.length, 4);
        assert.equal((await list(adminPath + "?issues=true")).find(event => event.kind === "courier.en_route").state, "failed");

        outcome = "rate_limited";
        await telegram.publish("reservation.new", entity);
        await queue.updateOne({ kind: "reservation.new" }, { $set: { attempts: 3, formatVersion: 2, text: "[STAGING] legacy text" } });
        await telegram.processQueue();
        assert.equal(sent.at(-1).text, "[STAGING] legacy text");
        assert.equal(sent.at(-1).parse_mode, undefined);
        assert.equal(sent.at(-1).reply_markup, undefined);
        const exhausted = (await list(adminPath + "?issues=true")).find(event => event.kind === "reservation.new");
        assert.equal(exhausted.state, "failed");
        assert.equal(exhausted.attempts, 4);
        assert.equal(exhausted.nextAttemptAt, undefined);

        await telegram.publish("reservation.confirmed", entity);
        await queue.updateOne({ kind: "reservation.confirmed" }, { $set: { state: "sending", leaseUntil: new Date(0) } });
        await telegram.processQueue();
        assert.equal((await list(adminPath + "?issues=true")).find(event => event.kind === "reservation.confirmed").state, "unknown");
        assert.equal(sent.length, 5);

        const qr = await (await call("/payments/orders/" + id, "GET", null, receipt.orderToken)).json();
        const settled = await originalFetch(pickupBase + "/payments/demo/qr", {
          method: "POST", headers: { Authorization: "Bearer " + qr.qrToken },
        });
        assert.equal(settled.status, 200);
        await throttle.updateOne({ _id: env.SMART_TELEGRAM_CHAT_ID }, { $set: { blockedUntil: new Date(0) } });
        await telegram.publish("payment.paid", await Order.findById(id));
        outcome = "sent";
        await Promise.all([telegram.processQueue(), telegram.processQueue()]);
        assert.equal(sent.length, 6);
        assert.match(sent.at(-1).text, /Акыркы төлөм суммасы: <b>90,00 сом<\/b>/);
        assert.match(sent.at(-1).text, /Төлөм ыкмасы: <b>MBANK · DEMO<\/b>\nТөлөм статусу: <b>Төлөндү<\/b>/);
        const unexpanded = (await list(adminPath)).filter(event => event.kind === "payment.paid");
        assert.equal(unexpanded.length, 1);
        assert.equal(unexpanded[0].preview, undefined);
        const search = new URLSearchParams({ preview: "true", state: "sent", search: "#" + id.slice(-8).toUpperCase() });
        const matching = await list(adminPath + "?" + search);
        assert.ok(matching.every(event => event.entityId === id && event.state === "sent"));
        const paymentPreview = matching.find(event => event.kind === "payment.paid");
        assert.equal(paymentPreview.preview, sent.at(-1).text);
        assert.equal(paymentPreview.previewFormat, "html");
        assert.deepEqual(paymentPreview.previewActions, sent.at(-1).reply_markup.inline_keyboard.flat());
        assert.ok(Date.parse(paymentPreview.sentAt) > 0);
        assert.equal(paymentPreview.text, undefined);
        assert.deepEqual(await list(adminPath + "?preview=true&search=%2E%2A"), []);
        await queue.updateOne({ _id: paymentPreview._id }, { $set: { formatVersion: 2, text: "[STAGING] retained 2.0 preview" } });
        const legacy = (await list(adminPath + "?" + search)).find(event => event.kind === "payment.paid");
        assert.equal(legacy.preview, "[STAGING] retained 2.0 preview");
        assert.equal(legacy.previewFormat, "plain");
        assert.equal(legacy.previewActions, undefined);
        await queue.updateOne({ _id: paymentPreview._id }, { $unset: { formatVersion: 1 } });
        assert.equal((await list(adminPath + "?" + search)).find(event => event.kind === "payment.paid").preview, undefined);

        process.env.APP_ENV = "production";
        await telegram.publish("reservation.cancelled", entity);
        await telegram.processQueue();
        assert.equal((await call(adminPath)).status, 404);
        assert.equal(sent.length, 6);
        assert.equal(await queue.countDocuments({ kind: "reservation.cancelled" }), 0);
      } finally {
        global.fetch = originalFetch;
        process.env.APP_ENV = "staging";
        for (const key of Object.keys(env)) delete process.env[key];
      }
    });

    await t.test("Manual QR settings, immutable images, bank review and transaction uniqueness", async () => {
      const settingsPath = "/payments/admin/settings";
      const getOptions = async () => (await call("/payments/options")).json();
      assert.equal((await getOptions()).mbankProvider, "mbank");
      assert.equal((await call(settingsPath, "GET", null, stagingAdmin)).status, 404);
      process.env.SMART_PAYMENT_MANUAL_ENABLED = "true";
      process.env.SMART_PAYMENT_QR_STORAGE_KEY = crypto.randomBytes(32).toString("hex");
      process.env.SMART_TELEGRAM_ENABLED = "true";
      await paymentRoutes.initializePayments();
      try {
        assert.equal((await call(settingsPath)).status, 401);
        const demo = await (await call(settingsPath, "GET", null, stagingAdmin)).json();
        assert.deepEqual(demo, { mode: "demo", recipient: "", hasQr: false, bankApiEnabled: false });
        assert.equal((await call(settingsPath, "PUT", { mode: "manual", recipient: "Synthetic cafe" }, stagingAdmin)).status, 409);
        const disabled = await call(settingsPath, "PUT", { mode: "bank_api", recipient: "" }, stagingAdmin);
        assert.equal(disabled.status, 409);
        assert.equal((await disabled.json()).code, "payment_api_disabled");
        assert.equal((await call("/payments/demo/webhook/mbank_api", "POST", {})).status, 404);

        const sharp = require("sharp");
        const fixture = background => sharp({ create: { width: 128, height: 128, channels: 3, background } }).png().toBuffer();
        const jpeg = await sharp({ create: { width: 128, height: 128, channels: 3, background: "#171717" } }).jpeg().toBuffer();
        const upload = (body, token = stagingAdmin) => fetch(pickupBase + settingsPath + "/image", {
          method: "PUT", body, headers: { Authorization: "Bearer " + token, "Content-Type": "application/octet-stream" },
        });
        const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
        assert.equal((await upload(svg)).status, 400);
        const oversized = await upload(Buffer.alloc(512 * 1024 + 1));
        assert.equal(oversized.status, 413);
        assert.equal((await oversized.json()).code, "invalid_payment_image");
        assert.equal((await upload(await fixture("#ffffff"), "invalid")).status, 401);
        assert.equal((await upload(await fixture("#ffffff"))).status, 200);
        const firstImage = await call(settingsPath + "/image", "GET", null, stagingAdmin);
        assert.equal(firstImage.headers.get("content-type"), "image/png");
        assert.equal(firstImage.headers.get("x-content-type-options"), "nosniff");
        const original = Buffer.from(await firstImage.arrayBuffer());
        const assets = mongoose.connection.collection("smartPaymentQrAssets");
        const asset = await assets.findOne({});
        assert.ok(asset.ciphertext.value().length > 0);
        assert.equal(asset.ciphertext.value().equals(original), false);

        const enable = () => call(settingsPath, "PUT", { mode: "manual", recipient: "Synthetic cafe" }, stagingAdmin);
        assert.equal((await enable()).status, 200);
        assert.equal((await getOptions()).mbankProvider, "mbank_manual");
        const realInput = { paymentProvider: "mbank_manual" };
        const summary = async () => (await (await call("/orders/dashboard/stats", "GET", null, stagingAdmin)).json()).todayRevenue;
        const baseline = await summary();
        const inputs = [["/orders", { ...checkout, tableNumber: 1 }], ["/pickup", checkout], ["/delivery/orders", deliveryInput]];
        const receipts = await Promise.all(inputs.map(async ([path, input]) => {
          const response = await call(path, "POST", { ...input, ...realInput }, null, crypto.randomUUID());
          assert.equal(response.status, 201);
          return response.json();
        }));
        const pathOf = receipt => "/payments/orders/" + receipt.order._id;
        const current = async receipt => (await (await call(pathOf(receipt), "GET", null, receipt.orderToken)).json());
        const rows = await Promise.all(receipts.map(current));
        assert.deepEqual(rows.map(row => row.amount), [9000, 9000, 19000]);
        assert.ok(rows.every(row => row.provider === "mbank_manual" && row.recipient === "Synthetic cafe" && !row.demo && row.qrAvailable && !row.qrToken));
        assert.equal(await summary(), baseline);
        assert.equal((await call("/orders", "POST", { ...checkout, tableNumber: 1, paymentProvider: "mbank" })).status, 409);
        assert.equal((await call(settingsPath, "PUT", { mode: "demo" }, receipts[0].orderToken)).status, 403);
        assert.equal((await call(pathOf(receipts[0]) + "/manual-qr", "GET", null, receipts[1].orderToken)).status, 403);

        assert.equal((await upload(jpeg)).status, 200);
        assert.equal((await getOptions()).mbankProvider, "mbank");
        const replaced = Buffer.from(await (await call(settingsPath + "/image", "GET", null, stagingAdmin)).arrayBuffer());
        assert.notDeepEqual(replaced, original);
        const oldImage = await call(pathOf(receipts[0]) + "/manual-qr", "GET", null, receipts[0].orderToken);
        assert.equal(oldImage.status, 200);
        assert.deepEqual(Buffer.from(await oldImage.arrayBuffer()), original);
        assert.equal((await call(settingsPath + "/image", "DELETE", null, stagingAdmin)).status, 200);
        assert.equal((await call(settingsPath + "/image", "GET", null, stagingAdmin)).status, 404);
        assert.equal((await enable()).status, 409);

        const decision = (receipt, body, token = stagingAdmin) => call("/payments/admin/" + receipt.order._id + "/decision", "POST", body, token);
        assert.equal((await decision(receipts[0], { action: "approve", transaction: "BANK-001" })).status, 409);
        for (const receipt of receipts) {
          const path = pathOf(receipt) + "/report";
          assert.equal((await call(path, "POST", null)).status, 401);
          const reported = await Promise.all([call(path, "POST", { status: "paid" }, receipt.orderToken), call(path, "POST", null, receipt.orderToken)]);
          assert.deepEqual(reported.map(response => response.status), [200, 200]);
          assert.equal((await current(receipt)).status, "review");
          assert.equal((await Order.findById(receipt.order._id)).paymentStatus, "pending");
        }
        assert.equal((await decision(receipts[0], { action: "approve", transaction: "BANK-001" }, receipts[0].orderToken)).status, 403);
        assert.equal((await decision(receipts[0], { action: "approve", transaction: "" })).status, 400);
        const approved = await Promise.all([
          decision(receipts[0], { action: "approve", transaction: "BANK-001" }),
          decision(receipts[1], { action: "approve", transaction: " bank 001 " }),
        ]);
        assert.deepEqual(approved.map(response => response.status).sort(), [200, 409]);
        assert.equal((await approved.find(response => response.status === 409).json()).code, "duplicate_payment_transaction");
        const paidIndex = approved.findIndex(response => response.ok);
        const paidReceipt = receipts[paidIndex];
        assert.equal((await current(paidReceipt)).status, "paid");
        assert.equal((await decision(paidReceipt, { action: "approve", transaction: "BANK-002" })).status, 409);
        assert.equal((await decision(receipts[2], { action: "reject" })).status, 200);
        assert.equal((await current(receipts[2])).status, "failed");
        assert.equal(await summary(), baseline + 90);
        const admin = await (await call("/payments/admin", "GET", null, stagingAdmin)).json();
        const audited = admin.payments.find(entry => entry.id === rows[paidIndex].id);
        assert.deepEqual(audited.history.map(event => event.status), ["review", "paid"]);
        assert.equal(audited.history[1].actor, process.env.ADMIN_USERNAME);
        assert.equal(audited.history[1].bankTransaction, "BANK001");
        assert.ok(Date.parse(audited.history[1].at) > 0);
        assert.ok(admin.totals.some(bucket => bucket._id.provider === "mbank_manual" && bucket._id.status === "paid" && !bucket.demo));
        assert.ok(admin.totals.some(bucket => bucket._id.provider === "mbank" && bucket.demo));
        assert.ok(admin.daily.some(bucket => bucket._id.provider === "mbank_manual" && bucket.amount >= 9000 && !bucket.demo));
        const search = new URLSearchParams({ search: paidReceipt.order._id.slice(-8), provider: "mbank", status: "paid" });
        const filtered = await (await call("/payments/admin?" + search, "GET", null, stagingAdmin)).json();
        assert.deepEqual(filtered.payments.map(entry => entry.id), [audited.id]);
        assert.ok(Date.parse(filtered.payments[0].createdAt) > 0);
        search.set("status", "review");
        assert.deepEqual((await (await call("/payments/admin?" + search, "GET", null, stagingAdmin)).json()).payments, []);

        const events = mongoose.connection.collection("smartTelegramEvents");
        const entityId = paidReceipt.order._id;
        let notifications = [];
        for (let attempts = 0; attempts < 20 && notifications.length < 2; attempts++) {
          notifications = await events.find({ entityId, kind: { $in: ["payment.review", "payment.paid"] } }).toArray();
          if (notifications.length < 2) await new Promise(resolve => setTimeout(resolve, 20));
        }
        assert.deepEqual(notifications.map(event => event.kind).sort(), ["payment.paid", "payment.review"]);
        assert.ok(notifications.every(event => event.text.includes("Акыркы төлөм суммасы: <b>90,00 сом</b>") && event.text.includes("Төлөм ыкмасы: <b>MBANK</b>") && !event.text.includes("BANK001")));
        process.env.APP_ENV = "production";
        try { assert.equal((await call(settingsPath, "GET", null, stagingAdmin)).status, 404); }
        finally { process.env.APP_ENV = "staging"; }
      } finally {
        delete process.env.SMART_PAYMENT_MANUAL_ENABLED;
        delete process.env.SMART_PAYMENT_QR_STORAGE_KEY;
        delete process.env.SMART_TELEGRAM_ENABLED;
      }
    });
    await t.test("Finik settlement is atomic across concurrent webhooks and restart recovery", async () => {
      const Order = require("../src/models/Order");
      const { settleFinikWebhook } = require("../src/utils/finikSettlement");
      const { startFinikWorker } = require("../src/utils/finikWorker");
      const { fulfillmentFilter } = require("../src/utils/finikFulfillment");
      const host = "finik-backend.invalid";
      const saved = Object.fromEntries(["APP_ENV", "CLIENT_URL", "FINIK_PUBLIC_ORIGIN", "FINIK_CREDENTIALS_MASTER_KEY",
        "SMART_TELEGRAM_ENABLED", "SMART_PAYMENT_ENABLED", "FINIK_SUPER_ADMIN_USERNAME", "FINIK_SUPER_ADMIN_PASSWORD_HASH"]
        .map(key => [key, process.env[key]]));
      Object.assign(process.env, { APP_ENV: "staging", CLIENT_URL: "https://finik-frontend.invalid", FINIK_PUBLIC_ORIGIN: "https://" + host,
        FINIK_CREDENTIALS_MASTER_KEY: crypto.randomBytes(32).toString("hex"), SMART_TELEGRAM_ENABLED: "true", SMART_PAYMENT_ENABLED: "true" });
      const keypair = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
      const events = mongoose.connection.collection("finik_webhook_events");
      const outbox = mongoose.connection.collection("finik_order_outbox");
      const telegram = mongoose.connection.collection("smartTelegramEvents");
      const now = new Date();
      const orderFor = expiresAt => Order.create({
        tableNumber: 1, items: [{ name: "Test tea", qty: 1, price: 4.57 }], status: "awaiting_payment",
        totalAmount: 4.57, paymentMethod: "online", payment: { id: crypto.randomUUID(), amount: 457,
          currency: "KGS", provider: "finik", status: "pending", expiresAt },
      });
      function callback(order, transactionId, amount = 4.57, tampered = false) {
        const body = JSON.stringify({ amount, fields: { paymentId: order.payment.id }, status: "succeeded", transactionId });
        const timestamp = String(+now);
        const canonical = ["post", "/api/payments/finik/webhook", "host:" + host + "&x-api-timestamp:" + timestamp, body].join("\n");
        const signature = crypto.sign("RSA-SHA256", Buffer.from(canonical), keypair.privateKey).toString("base64");
        return settleFinikWebhook({ host, "x-api-timestamp": timestamp, signature },
          Buffer.from(tampered ? body.replace("succeeded", "success") : body), host, now, keypair.publicKey);
      }
      let stop;
      let finikServer;
      try {
        const masterKey = process.env.FINIK_CREDENTIALS_MASTER_KEY;
        delete process.env.FINIK_CREDENTIALS_MASTER_KEY;
        assert.equal(await startFinikWorker({ set: () => assert.fail("Finik must stay disabled") }), undefined);
        assert.equal((await (await call("/payments/options")).json()).finik, false);
        const checkoutPaths = [
          ["/orders", { ...checkout, tableNumber: 1 }],
          ["/pickup", checkout],
          ["/delivery/orders", deliveryInput],
        ];
        orderClock = Date.parse(day + "T12:00:00+06:00");
        const beforeDisabledOrders = await Order.countDocuments();
        const beforeDisabledEvents = socketEvents.length;
        const beforeDisabledMessages = await telegram.countDocuments();
        for (const flag of ["false", "true"]) {
          process.env.SMART_PAYMENT_ENABLED = flag;
          for (const [path, payload] of checkoutPaths) {
            const result = await call(path, "POST", { ...payload, paymentProvider: "finik" }, null, crypto.randomUUID());
            assert.equal(result.status, 503);
            assert.equal((await result.json()).code, "finik_unavailable");
          }
        }
        assert.equal(await Order.countDocuments(), beforeDisabledOrders);
        assert.equal(socketEvents.length, beforeDisabledEvents);
        assert.equal(await telegram.countDocuments(), beforeDisabledMessages);
        process.env.FINIK_CREDENTIALS_MASTER_KEY = masterKey;

        await events.createIndex({ receivedAt: -1 });
        await outbox.createIndex({ nextAttemptAt: 1 });
        await mongoose.connection.collection("finik_test_payments").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 86400 });
        const awaiting = await orderFor(new Date(+now + 60_000));
        const expired = await orderFor(new Date(+now - 60_000));
        const orderId = String(awaiting._id);
        assert.equal(await Order.countDocuments({ ...fulfillmentFilter, _id: awaiting._id }), 0);
        assert.equal(await telegram.countDocuments({ entityId: orderId }), 0);
        assert.equal(await callback(awaiting, "finik-invalid-signature", 4.57, true), "invalid");
        assert.equal(await callback(awaiting, "finik-wrong-amount", 4.56), "needs_review");
        assert.equal(await callback(expired, "finik-late"), "late");
        assert.equal((await Order.findById(expired._id)).payment.status, "pending");
        assert.equal(await outbox.countDocuments(), 0);
        const outcomes = await Promise.all([
          callback(awaiting, "finik-success"), callback(awaiting, "finik-success"), callback(awaiting, "finik-competing"),
        ]);
        assert.equal(outcomes.filter(result => result === "confirmed").length, 1);
        assert.ok(outcomes.every(result => ["confirmed", "needs_review", "duplicate"].includes(result)));
        assert.equal(await events.countDocuments({ outcome: "confirmed" }), 1);
        assert.equal(await outbox.countDocuments({ _id: orderId, status: "queued" }), 1);
        assert.equal(await telegram.countDocuments({ entityId: orderId, kind: "order.new", state: "queued" }), 1);
        assert.equal((await Order.findById(awaiting._id)).status, "confirmed");
        assert.equal((await Order.findById(awaiting._id)).paymentStatus, "paid");
        assert.equal(await Order.countDocuments({ ...fulfillmentFilter, _id: awaiting._id }), 1);
        const emitted = [];
        const app = { set() {}, get: key => key === "io" ? { to: () => ({ emit: event => emitted.push(event) }) } : undefined };
        stop = await startFinikWorker(app);
        for (let i = 0; i < 40 && !await outbox.findOne({ _id: orderId, status: "done" }); i++) {
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        assert.equal(await outbox.countDocuments({ _id: orderId, status: "done" }), 1);
        assert.deepEqual(emitted, ["order:new", "order:updated"]);
        assert.equal((await Order.findById(expired._id)).status, "payment_expired");
        assert.equal(require("../src/utils/paymentService").countsTowardRevenue(await Order.findById(awaiting._id)), false);

        const mockFetch = global.fetch;
        let creates = 0;
        t.mock.method(global, "fetch", async (url, options) => {
          if (url !== "https://beta.api.acquiring.averspay.kg/v1/payment") return mockFetch(url, options);
          creates++;
          assert.equal(JSON.parse(options.body).Amount, 4.57);
          return new Response(null, { status: 302, headers: { location: "https://beta.qr.finik.kg/#synthetic" } });
        });
        const betaApp = express();
        betaApp.set("paymentsReady", true);
        betaApp.set("finikReady", true);
        betaApp.use("/api/payments", require("../src/routes/paymentRoutes"));
        finikServer = betaApp.listen(0, "127.0.0.1");
        await new Promise(resolve => finikServer.once("listening", resolve));
        const callFinik = (path, method, payload, token) => fetch("http://127.0.0.1:" + finikServer.address().port + "/api/payments" + path, {
          method, headers: { "Content-Type": "application/json", ...(token && { Authorization: "Bearer " + token }) },
          body: payload && JSON.stringify(payload),
        });
        const adminToken = signToken({ role: "admin" }, process.env.ADMIN_USERNAME);
        assert.equal((await callFinik("/admin/integrations")).status, 401);
        assert.equal((await callFinik("/admin/integrations", "GET", null, adminToken)).status, 403);
        const password = "synthetic-reauthorization";
        process.env.FINIK_SUPER_ADMIN_USERNAME = process.env.ADMIN_USERNAME;
        process.env.FINIK_SUPER_ADMIN_PASSWORD_HASH = await require("bcryptjs").hash(password, 10);
        const credentials = {
          FINIK_ACCOUNT_ID: "beta-test-account", FINIK_API_KEY: "synthetic-api-key",
          FINIK_API_URL: "https://beta.api.acquiring.averspay.kg", FINIK_CREATE_API_MODE: "web_sdk",
          FINIK_PLATFORM_MANAGED_MERCHANTS: "false", FINIK_WEBHOOK_SIGNATURE_HEADER: "signature",
          FINIK_PRIVATE_PEM: keypair.privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
        };
        assert.equal((await callFinik("/admin/integrations/credentials", "PUT", { credentials }, adminToken)).status, 403);
        assert.equal((await callFinik("/admin/integrations/credentials", "PUT", { credentials, password }, adminToken)).status, 204);
        const response = await callFinik("/admin/integrations", "GET", null, adminToken);
        assert.equal(response.status, 200);
        const meta = await response.text();
        assert.equal(JSON.parse(meta).enabled, false);
        assert.equal((await (await callFinik("/options")).json()).finik, false);
        assert.equal(meta.includes(credentials.FINIK_API_KEY), false);
        assert.equal(meta.includes("PRIVATE KEY"), false);
        const checkoutOrder = await orderFor(new Date(Date.now() + 60_000));
        assert.equal((await callFinik("/orders/" + checkoutOrder._id + "/finik", "POST")).status, 401);
        await mongoose.connection.collection("finik_settings").updateOne({ _id: "beta" }, { $set: { enabled: true } });
        await Order.updateOne({ _id: checkoutOrder._id }, { $set: { "payment.finikAccountId": credentials.FINIK_ACCOUNT_ID } });
        const owner = signToken({ role: "customer" }, checkoutOrder._id);
        const finikPath = "/orders/" + checkoutOrder._id + "/finik";
        const responses = await Promise.all([callFinik(finikPath, "POST", null, owner), callFinik(finikPath, "POST", null, owner)]);
        assert.ok(responses.some(result => result.status === 200));
        assert.ok(responses.every(result => [200, 409].includes(result.status)));
        assert.equal((await (await callFinik(finikPath, "POST", null, owner)).json()).url, "https://beta.qr.finik.kg/#synthetic");
        assert.equal((await (await callFinik("/orders/" + checkoutOrder._id, "GET", null, owner)).json()).url, "https://beta.qr.finik.kg/#synthetic");
        assert.equal(creates, 1);
        assert.equal((await Order.findById(checkoutOrder._id)).status, "awaiting_payment");
        await Order.updateOne({ _id: checkoutOrder._id }, { $set: { "payment.expiresAt": new Date(+now - 1000) } });
        assert.equal((await callFinik(finikPath, "POST", null, owner)).status, 409);
        assert.equal((await Order.findById(checkoutOrder._id)).payment.id, checkoutOrder.payment.id);

        orderClock = Date.parse(day + "T12:00:00+06:00");
        const beforeSocket = socketEvents.length;
        const channelOrders = await Promise.all([
          call("/orders", "POST", { ...checkout, tableNumber: 1, paymentProvider: "finik" }, null, crypto.randomUUID()),
          call("/pickup", "POST", { ...checkout, paymentProvider: "finik" }, null, crypto.randomUUID()),
          call("/delivery/orders", "POST", { ...deliveryInput, paymentProvider: "finik" }, null, crypto.randomUUID()),
        ]);
        assert.deepEqual(channelOrders.map(result => result.status), [201, 201, 201]);
        const receipts = await Promise.all(channelOrders.map(result => result.json()));
        const channelIds = receipts.map(result => result.order._id);
        assert.deepEqual(receipts.map(result => result.order.status), ["awaiting_payment", "awaiting_payment", "awaiting_payment"]);
        const channelDrafts = await Promise.all(channelIds.map(id => Order.findById(id)));
        assert.deepEqual(channelDrafts.map(order => order.payment.amount), [9000, 9000, 19000]);
        assert.equal(socketEvents.length, beforeSocket);
        assert.equal(await telegram.countDocuments({ entityId: { $in: channelIds } }), 0);
        assert.equal(await Order.countDocuments({ ...fulfillmentFilter, _id: { $in: channelIds } }), 0);
        const adminOrders = await (await call("/orders", "GET", null, stagingAdmin)).json();
        assert.ok(adminOrders.every(order => !channelIds.includes(order._id)));
        for (const [index, order] of channelDrafts.entries()) {
          assert.equal(await callback(order, "finik-channel-" + index, order.payment.amount / 100), "confirmed");
        }
        assert.equal(await Order.countDocuments({ ...fulfillmentFilter, _id: { $in: channelIds } }), 3);
        assert.equal(await telegram.countDocuments({ entityId: { $in: channelIds }, kind: "order.new" }), 3);
        assert.equal((await Order.findById(channelIds[2])).deliveryState, "unassigned");
      } finally {
        stop?.();
        if (finikServer) { finikServer.closeAllConnections(); await new Promise(resolve => finikServer.close(resolve)); }
        for (const [key, value] of Object.entries(saved)) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    });
  } finally {
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    await mongoose.disconnect();
    await direct.close();
    replica.kill();
    await closed;
    if (dirname(dbpath) === tempRoot && basename(dbpath).startsWith("cafe-booking-mongo-")) {
      await rm(dbpath, { recursive: true, force: true });
    }
  }
});
