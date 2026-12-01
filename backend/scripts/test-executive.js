require("dotenv").config();
const { PrismaClient } = require("@prisma/client");
const jwt = require("jsonwebtoken");
const prisma = new PrismaClient();

const BASE = process.env.TEST_BASE_URL || "http://localhost:5000";
const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET) {
  console.error("JWT_SECRET not set in .env — cannot mint admin token.");
  process.exit(1);
}

let passed = 0;
let failed = 0;
const failures = [];

function ok(name, condition, detail) {
  if (condition) {
    passed++;
    console.log(`PASS  ${name}`);
  } else {
    failed++;
    failures.push({ name, detail });
    console.log(`FAIL  ${name}  ${detail || ""}`);
  }
}

async function req(method, path, body, token) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

async function main() {
  console.log(`Testing against ${BASE}\n`);

  const admin = await prisma.user.findFirst({ where: { role: "admin" } });
  if (!admin) {
    console.error("No admin user found in DB. Create one first.");
    process.exit(1);
  }

  const adminToken = jwt.sign(
    { userId: admin.id, role: admin.role, email: admin.email },
    JWT_SECRET,
    { expiresIn: "1h" }
  );

  const testUser = await prisma.user.findFirst({
    where: { role: "member" },
    orderBy: { createdAt: "asc" },
  });
  if (!testUser) {
    console.error("No non-admin user found in DB for assignment tests.");
    process.exit(1);
  }

  console.log(`Using admin: ${admin.fullName} (${admin.id})`);
  console.log(`Using test user: ${testUser.fullName} (${testUser.id})\n`);

  const createdPositionIds = [];
  const createdAssignmentIds = [];

  try {
    console.log("--- PUBLIC ROUTES ---");

    const tree = await req("GET", "/api/executive/tree");
    ok("GET /tree returns 200", tree.status === 200, `got ${tree.status}`);
    ok("GET /tree has success true", tree.json?.success === true);
    ok("GET /tree returns array", Array.isArray(tree.json?.tree));
    ok("GET /tree has at least one root", (tree.json?.tree?.length || 0) > 0);
    const chair = tree.json?.tree?.find((n) => n.title === "Chairperson");
    ok("GET /tree contains Chairperson root", !!chair);
    ok("Chairperson has children", (chair?.children?.length || 0) > 0);

    const positionsPublic = await req("GET", "/api/executive/positions");
    ok("GET /positions returns 200", positionsPublic.status === 200);
    ok("GET /positions returns array", Array.isArray(positionsPublic.json?.positions));

    console.log("\n--- AUTH GUARD ---");

    const noAuthTree = await req("GET", "/api/executive/positions");
    ok("GET /positions without token still works (public)", noAuthTree.status === 200);

    const noAuthCreate = await req("POST", "/api/executive/positions", {
      title: "Nope", category: "test", level: 99,
    });
    ok("POST /positions without token blocked", noAuthCreate.status === 401 || noAuthCreate.status === 403, `got ${noAuthCreate.status}`);

    const noAuthStats = await req("GET", "/api/executive/stats");
    ok("GET /stats without token blocked", noAuthStats.status === 401 || noAuthStats.status === 403, `got ${noAuthStats.status}`);

    console.log("\n--- POSITION CRUD ---");

    const uniqueTitle = `Test Position ${Date.now()}`;
    const createPos = await req(
      "POST",
      "/api/executive/positions",
      { title: uniqueTitle, category: "test", level: 50, description: "auto-created by test script" },
      adminToken
    );
    ok("POST /positions returns 201", createPos.status === 201, `got ${createPos.status}`);
    ok("POST /positions returns position", !!createPos.json?.position?.id);
    if (createPos.json?.position?.id) createdPositionIds.push(createPos.json.position.id);

    const newId = createPos.json?.position?.id;

    const dupe = await req(
      "POST",
      "/api/executive/positions",
      { title: uniqueTitle, category: "test", level: 50 },
      adminToken
    );
    ok("Duplicate title returns 409", dupe.status === 409, `got ${dupe.status}`);

    const renamedTitle = `${uniqueTitle} renamed`;
    const updatePos = await req(
      "PUT",
      `/api/executive/positions/${newId}`,
      { title: renamedTitle, level: 51 },
      adminToken
    );
    ok("PUT /positions/:id returns 200", updatePos.status === 200, `got ${updatePos.status}`);
    ok("PUT /positions/:id updated title", updatePos.json?.position?.title === renamedTitle);

    const cycleTest = await req(
      "PUT",
      `/api/executive/positions/${newId}`,
      { parentId: newId },
      adminToken
    );
    ok("Self-parent is rejected", cycleTest.status === 400, `got ${cycleTest.status}`);

    console.log("\n--- ASSIGNMENTS ---");

    const assign = await req(
      "POST",
      "/api/executive/assignments",
      { userId: testUser.id, positionId: newId },
      adminToken
    );
    ok("POST /assignments returns 201", assign.status === 201, `got ${assign.status}`);
    ok("POST /assignments returns assignment", !!assign.json?.assignment?.id);
    if (assign.json?.assignment?.id) createdAssignmentIds.push(assign.json.assignment.id);

    const assignAgain = await req(
      "POST",
      "/api/executive/assignments",
      { userId: testUser.id, positionId: newId },
      adminToken
    );
    ok("Assigning filled position returns 409", assignAgain.status === 409, `got ${assignAgain.status}`);

    const listAssignments = await req("GET", "/api/executive/assignments", null, adminToken);
    ok("GET /assignments returns 200", listAssignments.status === 200);
    ok("GET /assignments returns array", Array.isArray(listAssignments.json?.assignments));

    const updateContact = await req(
      "PUT",
      `/api/executive/assignments/${createdAssignmentIds[0]}`,
      { customPhone: "+254700000000", customEmail: "custom@test.local" },
      adminToken
    );
    ok("PUT /assignments/:id returns 200", updateContact.status === 200, `got ${updateContact.status}`);
    ok("Custom phone saved", updateContact.json?.assignment?.customPhone === "+254700000000");

    console.log("\n--- BULK ASSIGN ---");

    const bulkPositions = [];
    for (let i = 0; i < 3; i++) {
      const t = `Bulk Test Pos ${Date.now()}-${i}`;
      const r = await req(
        "POST",
        "/api/executive/positions",
        { title: t, category: "test-bulk", level: 60 + i },
        adminToken
      );
      if (r.json?.position?.id) bulkPositions.push(r.json.position.id);
    }
    ok("Created 3 bulk test positions", bulkPositions.length === 3);

    const bulkAssign = await req(
      "POST",
      "/api/executive/assignments/bulk",
      { items: bulkPositions.map((pid) => ({ userId: testUser.id, positionId: pid })) },
      adminToken
    );
    ok("POST /assignments/bulk returns 200", bulkAssign.status === 200, `got ${bulkAssign.status}`);
    ok("Bulk created 3", bulkAssign.json?.created === 3, `created=${bulkAssign.json?.created}`);
    ok("Bulk skipped 0", bulkAssign.json?.skipped === 0);

    const bulkAssignAgain = await req(
      "POST",
      "/api/executive/assignments/bulk",
      { items: bulkPositions.map((pid) => ({ userId: testUser.id, positionId: pid })) },
      adminToken
    );
    ok("Bulk re-assign skips 3", bulkAssignAgain.json?.skipped === 3, `skipped=${bulkAssignAgain.json?.skipped}`);
    ok("Bulk re-assign reports errors", Array.isArray(bulkAssignAgain.json?.errors) && bulkAssignAgain.json.errors.length === 3);

    const bulkList = await req("GET", "/api/executive/assignments", null, adminToken);
    const bulkIds = (bulkList.json?.assignments || [])
      .filter((a) => bulkPositions.includes(a.positionId))
      .map((a) => a.id);
    ok("Bulk assignments visible in list", bulkIds.length === 3);

    console.log("\n--- BULK REMOVE ---");

    const bulkRemove = await req(
      "POST",
      "/api/executive/assignments/bulk-remove",
      { ids: bulkIds },
      adminToken
    );
    ok("POST /assignments/bulk-remove returns 200", bulkRemove.status === 200);
    ok("Bulk removed 3", bulkRemove.json?.removed === 3, `removed=${bulkRemove.json?.removed}`);

    console.log("\n--- SINGLE REMOVE ---");

    const removeOne = await req(
      "DELETE",
      `/api/executive/assignments/${createdAssignmentIds[0]}`,
      null,
      adminToken
    );
    ok("DELETE /assignments/:id returns 200", removeOne.status === 200, `got ${removeOne.status}`);

    const history = await prisma.executiveHistory.findMany({
      where: { userId: testUser.id, positionId: newId },
    });
    ok("History row created on removal", history.length > 0);

    console.log("\n--- STATS + USERS ---");

    const stats = await req("GET", "/api/executive/stats", null, adminToken);
    ok("GET /stats returns 200", stats.status === 200);
    ok("Stats has totalPositions", typeof stats.json?.stats?.totalPositions === "number");
    ok("Stats has byCategory array", Array.isArray(stats.json?.stats?.byCategory));

    const usersSearch = await req("GET", "/api/executive/users?q=&page=1&limit=5", null, adminToken);
    ok("GET /users returns 200", usersSearch.status === 200);
    ok("GET /users returns array", Array.isArray(usersSearch.json?.users));
    ok("GET /users respects limit", (usersSearch.json?.users?.length || 0) <= 5);

    console.log("\n--- DELETE POSITION ---");

    const delDefault = await req("DELETE", "/api/executive/positions/" + newId, null, adminToken);
    ok("DELETE non-default position succeeds", delDefault.status === 200, `got ${delDefault.status}`);

    const defaultPos = await prisma.executivePosition.findFirst({ where: { isDefault: true } });
    if (defaultPos) {
      const delDefaultPos = await req(
        "DELETE",
        `/api/executive/positions/${defaultPos.id}`,
        null,
        adminToken
      );
      ok("DELETE default position blocked without force", delDefaultPos.status === 400, `got ${delDefaultPos.status}`);
    }

    console.log("\n--- CLEANUP ---");

    for (const pid of bulkPositions) {
      await req("DELETE", `/api/executive/positions/${pid}?force=true`, null, adminToken);
    }
    for (const pid of createdPositionIds) {
      await req("DELETE", `/api/executive/positions/${pid}?force=true`, null, adminToken);
    }

    await prisma.notification.deleteMany({
      where: {
        userId: testUser.id,
        type: { in: ["executive_assigned", "executive_removed"] },
        createdAt: { gte: new Date(Date.now() - 5 * 60 * 1000) },
      },
    });

    await prisma.executiveHistory.deleteMany({
      where: {
        userId: testUser.id,
        removedAt: { gte: new Date(Date.now() - 5 * 60 * 1000) },
      },
    });

    console.log("Cleanup done.");
  } catch (err) {
    console.error("\nTest script crashed:", err);
    failed++;
    failures.push({ name: "script crash", detail: err.message });
  } finally {
    await prisma.$disconnect();
  }

  console.log(`\n========================================`);
  console.log(`PASSED: ${passed}`);
  console.log(`FAILED: ${failed}`);
  if (failed > 0) {
    console.log("\nFailures:");
    for (const f of failures) console.log(`  - ${f.name} ${f.detail || ""}`);
    process.exit(1);
  }
  console.log("All checks passed.");
}

main();