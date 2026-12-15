const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const { test, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");

let testEnv;
const PROJECT_ID = process.env.GCP_PROJECT || "demo-no-project";
const ALICE_UID = "alice_123";
const BOB_UID = "bob_456";
const LEDGER_ID = "december_v7";

const [emulatorHost, emulatorPortStr] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085").split(":");
const emulatorPort = parseInt(emulatorPortStr, 10);

before(async () => {
  const rules = fs.readFileSync("./firestore.rules", "utf8");
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules,
      host: emulatorHost,
      port: emulatorPort,
    },
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

beforeEach(async () => {
  if (testEnv) {
    await testEnv.clearFirestore();
  }
});

test("Unauthenticated user cannot read or write ledger or subcollections", async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  const now = new Date(Date.now() - 1000);
  await assertFails(unauthDb.collection("users").doc(ALICE_UID).collection("ledgers").get());
  await assertFails(
    unauthDb.collection("users").doc(ALICE_UID).collection("ledgers").doc(LEDGER_ID).set({
      userId: ALICE_UID,
      initialCash: 5760,
      selectedDay: "07-Dec",
      dayFilterMode: "all31",
      createdAt: now,
      updatedAt: now,
    })
  );
  await assertFails(
    unauthDb.collection("users").doc(ALICE_UID).collection("ledgers").doc(LEDGER_ID).collection("days").get()
  );
});

test("Authenticated owner can create, list, and partially update ledger, days, cigarettes, and expenses", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const created = new Date(Date.now() - 10000);
  const ledgerRef = aliceDb.collection("users").doc(ALICE_UID).collection("ledgers").doc(LEDGER_ID);

  await assertSucceeds(
    ledgerRef.set({
      userId: ALICE_UID,
      initialCash: 5760,
      selectedDay: "07-Dec",
      dayFilterMode: "all31",
      createdAt: created,
      updatedAt: created,
    })
  );

  await assertSucceeds(
    ledgerRef.update({
      initialCash: 6000,
      selectedDay: "08-Dec",
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  const dayRef = ledgerRef.collection("days").doc("07-Dec");
  await assertSucceeds(
    dayRef.set({
      day: "07-Dec",
      dayOrder: 7,
      cash: 370,
      card: 0,
      ded1: 1370,
      rec1: "فەرە",
      ded2: 0,
      rec2: "",
      ded3: 0,
      rec3: "",
      addition: 0,
      notes: "بۆ فەرە هیچی لامان نەماوە",
      createdAt: created,
      updatedAt: created,
    })
  );

  await assertSucceeds(
    dayRef.update({
      cash: 450,
      ded2: 100,
      rec2: "ئەحمەد",
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  const cigRef = ledgerRef.collection("cigarettes").doc("cig_01");
  await assertSucceeds(
    cigRef.set({
      sortOrder: 1,
      name: "مالیبۆڕۆی گۆڵد",
      q1: 9.6,
      q2: 35,
      rem: 0,
      cost: 60,
      sell: 85,
      createdAt: created,
      updatedAt: created,
    })
  );

  await assertSucceeds(
    cigRef.update({
      rem: 2,
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  const expRef = ledgerRef.collection("expenses").doc("exp_02");
  await assertSucceeds(
    expRef.set({
      sortOrder: 2,
      type: "کرێی دوکان",
      amount: 3200,
      createdAt: created,
      updatedAt: created,
    })
  );

  await assertSucceeds(ledgerRef.collection("days").get());
  await assertSucceeds(ledgerRef.collection("cigarettes").get());
  await assertSucceeds(ledgerRef.collection("expenses").get());
});

test("Cross-user isolation: Bob cannot read or write Alice's ledger or subcollections", async () => {
  const created = new Date(Date.now() - 10000);
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const aliceLedger = context.firestore().collection("users").doc(ALICE_UID).collection("ledgers").doc(LEDGER_ID);
    await aliceLedger.set({
      userId: ALICE_UID,
      initialCash: 5760,
      selectedDay: "07-Dec",
      dayFilterMode: "all31",
      createdAt: created,
      updatedAt: created,
    });
    await aliceLedger.collection("days").doc("01-Dec").set({
      day: "01-Dec",
      dayOrder: 1,
      cash: 2220,
      card: 1415,
      ded1: 0,
      rec1: "",
      ded2: 0,
      rec2: "",
      ded3: 0,
      rec3: "",
      addition: 0,
      notes: "",
      createdAt: created,
      updatedAt: created,
    });
  });

  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();
  const aliceLedgerForBob = bobDb.collection("users").doc(ALICE_UID).collection("ledgers").doc(LEDGER_ID);
  await assertFails(aliceLedgerForBob.get());
  await assertFails(aliceLedgerForBob.collection("days").get());
  await assertFails(aliceLedgerForBob.update({ initialCash: 0, updatedAt: new Date(Date.now() - 1000) }));
  await assertFails(aliceLedgerForBob.collection("days").doc("01-Dec").update({ cash: 9999, updatedAt: new Date(Date.now() - 1000) }));
});

test("Rejects ghost fields, @DocumentId 'id' leakage, immutable field mutations, and future timestamps", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const created = new Date(Date.now() - 10000);
  const ledgerRef = aliceDb.collection("users").doc(ALICE_UID).collection("ledgers").doc(LEDGER_ID);

  // Reject ghost 'id' field in create
  await assertFails(
    ledgerRef.set({
      id: LEDGER_ID,
      userId: ALICE_UID,
      initialCash: 5760,
      selectedDay: "07-Dec",
      dayFilterMode: "all31",
      createdAt: created,
      updatedAt: created,
    })
  );

  // Reject tampered future timestamp
  await assertFails(
    ledgerRef.set({
      userId: ALICE_UID,
      initialCash: 5760,
      selectedDay: "07-Dec",
      dayFilterMode: "all31",
      createdAt: new Date(Date.now() + 60000),
      updatedAt: new Date(Date.now() + 60000),
    })
  );

  // Valid create
  await assertSucceeds(
    ledgerRef.set({
      userId: ALICE_UID,
      initialCash: 5760,
      selectedDay: "07-Dec",
      dayFilterMode: "all31",
      createdAt: created,
      updatedAt: created,
    })
  );

  // Reject immutable createdAt mutation
  await assertFails(
    ledgerRef.update({
      createdAt: new Date(Date.now() - 1000),
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  // Reject invalid dayFilterMode
  await assertFails(
    ledgerRef.update({
      dayFilterMode: "invalid_mode",
      updatedAt: new Date(Date.now() - 1000),
    })
  );
});
