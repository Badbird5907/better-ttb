import type { Course } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { collectCourseCodes, isGroupNode, type ReqNode } from "./ast";
import { courseRequirements } from "./conditions";
import { buildRequisiteGraph } from "./graph";
import { evaluateReq } from "./satisfies";

function offering(code: string, prerequisitesText: string, corequisitesText = "", note = "", sectionCode = "F"): Course {
  return {
    code, sectionCode, faculty: { code: "ARTSC" },
    cmCourseInfo: { prerequisitesText, corequisitesText },
    notes: [{ type: "COURSE", content: note }],
  } as Course;
}

function read(course: Course) {
  return courseRequirements(course, buildRequisiteGraph([course]));
}

function nodes(root: ReqNode | null): ReqNode[] {
  return root ? [root, ...(isGroupNode(root) ? root.children.flatMap(nodes) : [])] : [];
}

describe("published routes", () => {
  it("scopes both lists in CSC309H1, keeping the Engineering pair together", () => {
    const heading = "Prerequisite for Faculty of Applied Science and Engineering students";
    const raw = '<p>CSC209H1/ CSC209H5/ CSCB09H3</p> <p><strong>' + heading +
      ':</strong> <a href="/course/ESC180H1">ESC180H1</a>/ ESC190H1/ (APS105H1, ECE244H1)</p>';
    const { prereq } = read(offering("CSC309H1", raw));
    expect(prereq.notes.join(" ")).toContain(heading);
    expect(prereq.root).toMatchObject({
      type: "or", children: [{ exceptFaculties: ["APSC"] }, { label: heading, faculties: ["APSC"] }],
    });
    if (prereq.root?.type !== "or") throw Error("Expected both routes");
    const [regular, engineering] = prereq.root.children;
    expect(evaluateReq(regular!, { ESC180H1: 75 })).toBe("unmet");
    expect(evaluateReq(engineering!, { ESC180H1: 75 })).toBe("met");
    expect(evaluateReq(engineering!, { APS105H1: 75 })).toBe("unmet");
    expect(evaluateReq(engineering!, { APS105H1: 75, ECE244H1: 75 })).toBe("met");
    expect(evaluateReq(engineering!, { CSC209H1: 75 })).toBe("unmet");
  });

  it("keeps CSC265H1's concurrent group on the CSC240H1 route only", () => {
    const stats = "MAT377H1/ STA237H1/ STA247H1/ STA255H1/ STA257H1";
    const raw =
      "<p>minimum of 70% in CSC240H1/ (minimum of 85% in CSC236H1/ minimum of 85% in CSC236H5/ minimum of 85% in CSCB36H3, " + stats + ") </p>" +
      "<p>Notes: Students who have completed CSC240H1 must enrol in " + stats + " concurrently with CSC265H1, if they have not already completed one of those courses. Students who have completed additional 200- or 300-level Mathematics courses may submit a prerequisite waiver request for permission to complete the statistics requirement as a co-requisite or to consider other courses as appropriate preparation for CSC265H1.</p>";
    const { prereq, permission } = read(offering("CSC265H1", raw));
    expect(permission).toBe(false);
    expect(prereq.notes.join(" ")).toContain("waiver request for permission");
    if (prereq.root?.type !== "or") throw Error("Expected two routes");
    const [enriched, standard] = prereq.root.children;
    const concurrent = nodes(enriched!).filter((node) => node.concurrentWith);
    expect(concurrent).toHaveLength(1);
    expect(concurrent[0]!.concurrentWith?.type).toBe("or");
    expect(collectCourseCodes(concurrent[0]!.concurrentWith!)).toEqual(stats.split("/ "));
    expect(nodes(standard!).some((node) => node.concurrentWith)).toBe(false);
    expect(evaluateReq(prereq.root, { CSC240H1: 75 })).toBe("unknown");
    expect(evaluateReq(prereq.root, { CSC240H1: 75, STA247H1: null })).toBe("met");
    expect(evaluateReq(prereq.root, { CSC236H1: 85 })).toBe("unmet");
  });

  it("preserves CSC258H1's independent thresholds and ignores practical assignments", () => {
    const raw = "<p>(60% or higher in (CSC148H1/ CSC148H5/ CSCA48H3), 60% or higher in (CSC165H1/ CSC240H1/ MAT102H5/ MATA67H3/ CSCA67H3))/ 60% or higher in CSC111H1</p>";
    const course = offering("CSC258H1", raw, "", "<p>Students enrolled in LEC0101 must enrol in PRA5101</p>");
    const graph = buildRequisiteGraph([course]);
    const { prereq } = courseRequirements(course, graph);
    expect(prereq).toBe(graph.nodes.get(course.code)!.requisites.prereq);
    expect(evaluateReq(prereq.root, { CSC148H1: 65, CSC165H1: 60 })).toBe("met");
    expect(evaluateReq(prereq.root, { CSC148H1: 65, CSC165H1: 59 })).toBe("unmet");
    expect(evaluateReq(prereq.root, { CSC148H1: 65, CSC165H1: null })).toBe("unknown");
    expect(evaluateReq(prereq.root, { CSC148H1: 65, CSC165H1: null, CSC111H1: 60 })).toBe("met");
  });

  it("uses an exemption in the corequisite field without offering it to everyone", () => {
    const engineering = "<p>For students in the Faculty of Applied Science and Engineering: CHE249H1</p>";
    const exemption = "<p>Faculty of Arts and Science pre-requisite requirements <u>do not apply</u> to the students in the Faculty of Applied Science and Engineering who choose to take this course.</p>";
    const { prereq, coreq } = read(offering("MUN221H1", "ECO105Y1", engineering + exemption));
    expect(prereq.root).toMatchObject({ type: "or", children: [{ code: "ECO105Y1", exceptFaculties: ["APSC"] }] });
    expect(prereq.notes.join(" ")).toContain("do not apply");
    expect(coreq.root).toMatchObject({ type: "or", children: [{ faculties: ["APSC"] }] });
    const arts = "<p>For students in the Faculty of Arts and Science: MUN221H1/ ECO200Y1</p>";
    const both = read(offering("MUN220H1", "ECO105Y1", arts + engineering + exemption));
    expect(both.coreq.root).toMatchObject({ type: "or", children: [{ faculties: ["ARTSC"] }, { faculties: ["APSC"] }] });
    expect(read(offering("MUN220H1", "ECO105Y1", arts + engineering)).prereq.root?.type).toBe("course");
  });

  it("does not treat unknown program membership as a choice or as a faculty", () => {
    const { prereq } = read(offering("BCH374Y1", "For Specialist: BCH242Y1. For Major: BCH210H1."));
    expect(evaluateReq(prereq.root, { BCH210H1: 75 })).toBe("unknown");
    expect(evaluateReq(prereq.root, {})).toBe("unmet");
    expect(nodes(prereq.root).filter((node) => node.condition === "review")).toHaveLength(2);
  });
});

describe("conditions in prose", () => {
  it.each([
    ["CSC148H1 or permission of the instructor", "or"],
    ["CSC148H1 and permission of the instructor", "and"],
    ["CSC148H1.<p>Note: Students must obtain consent of the instructor.</p>", "and"],
    ["CSC148H1.<p>Approval of the Department is required.</p>", "and"],
    ["CSC148H1. Note: Students must also have permission of instructor.", "and"],
  ])("keeps the scope of %s", (raw, join) => {
    const { permission, prereq } = read(offering("CSC200H1", raw));
    expect(permission).toBe(true);
    expect(prereq.root).toMatchObject({ type: join, children: [{ code: "CSC148H1" }, { condition: "permission" }] });
  });

  it("does not let approval stand in for another requirement in the same sentence", () => {
    const raw = "Fourth year standing in Biology Specialist or Major Program, 3.0 CGPA and permission of instructor";
    const { prereq } = read(offering("BIO400Y5", raw));
    expect(nodes(prereq.root).flatMap((node) => node.condition ?? [])).toEqual(["standing", "gpa", "permission"]);
    expect(nodes(prereq.root).some((node) => node.type === "or")).toBe(false);
    const application = read(offering("BCB430Y1", "Permission of the course coordinator (application required)."));
    expect(nodes(application.prereq.root).some((node) => node.condition === "review")).toBe(true);
  });

  it("keeps an additional course and only offers permission where required", () => {
    const raw = "CSC148H1.<p>Additional prerequisite: CSC165H1</p><p>Approval of the instructor is not required.</p>";
    const { prereq, permission } = read(offering("CSC200H1", raw));
    expect(permission).toBe(false);
    expect(evaluateReq(prereq.root, { CSC148H1: null })).toBe("unmet");
    expect(evaluateReq(prereq.root, { CSC148H1: null, CSC165H1: null })).toBe("met");
    const note = read(offering("CSC200H1", "CSC148H1. Note: Completion of CSC165H1."));
    expect(note.prereq.root).toEqual(prereq.root);
  });

  it("keeps an equivalent, an unsupported condition and information distinct", () => {
    const raw = "CSC148H1 or equivalent.<p>Note: A minimum CGPA of 3.0 is required.</p><p>A portfolio is required.</p><p>MAT137Y1 recommended.</p>";
    const { prereq, permission } = read(offering("CSC200H1", raw));
    expect(permission).toBe(false);
    expect(nodes(prereq.root).flatMap((node) => node.condition ?? [])).toEqual(["equivalence", "gpa", "review"]);
    expect(prereq.notes.join(" ")).toContain("MAT137Y1 recommended");
    expect(collectCourseCodes(prereq.root)).toEqual(["CSC148H1"]);
  });

  it("keeps both companions alongside the separate permission condition", () => {
    const raw = "[CITA01H3 and CITA02H3] or [CITA01H3 and CITA02H3 as co-requisites with permission]";
    const { prereq, permission } = read(offering("CITB01H3", raw));
    expect(permission).toBe(true);
    expect(prereq.root).toMatchObject({ type: "or", children: [
      { type: "and" }, { type: "and", children: [
        { concurrentWith: { type: "and", children: [{ code: "CITA01H3" }, { code: "CITA02H3" }] } },
        { condition: "permission" },
      ] },
    ] });
  });

  it("keeps the replacement course beside its permission and leaves unrelated courses in place", () => {
    const raw = "BIO120H1, BIO230H1/BIO255H1, BCH242Y1 (Note: BCH210H1 may be acceptable with permission of instructor)";
    const { prereq, permission } = read(offering("MGY311Y1", raw));
    expect(permission).toBe(true);
    expect(prereq.root).toMatchObject({ type: "and", children: [
      { code: "BIO120H1" }, { type: "or" }, { type: "or", children: [
        { code: "BCH242Y1" }, { type: "and", children: [{ code: "BCH210H1" }, { condition: "permission" }] },
      ] },
    ] });
  });
});

describe("the selected offering", () => {
  it("distinguishes a missing record from an official empty one", () => {
    const listed = offering("CSC100H1", "", "No corequisites");
    const missing = { ...listed, sectionCode: "S" as const, cmCourseInfo: null };
    const graph = buildRequisiteGraph([listed, missing]);
    expect(courseRequirements(missing, graph).sourceAvailable).toBe(false);
    expect(courseRequirements(listed, graph)).toMatchObject({ sourceAvailable: true, prereq: { root: null }, coreq: { root: null } });
  });

  it("does not inherit a preferred section's wording, permission or advice", () => {
    const fall = offering("CSC200H1", "CSC148H1 or permission", "MAT137Y1");
    const spring = offering("CSC200H1", "CSC111H1", "", "", "S");
    spring.cmCourseInfo!.recommendedPreparation = "STA130H1 or permission";
    const graph = buildRequisiteGraph([spring, fall]);
    expect(courseRequirements(spring, graph)).toMatchObject({
      permission: false, prereq: { root: { code: "CSC111H1" } }, coreq: { root: null }, recprep: { root: { type: "or" } },
    });
    expect(courseRequirements(fall, graph).permission).toBe(true);
  });

  it("resolves the timetable placeholder independently for CSC398H5 F and S", () => {
    const text = "<p>Appropriate prerequisite requirement(s) will be available on the UTM timetable along with the topic title prior to course registration.</p>";
    const fall = offering("CSC398H5", text, "", "<p>Prerequisites: A minimum of 8.0 credits, including CSC207H5</p>");
    const spring = offering("CSC398H5", text, "", "<p>Prerequisite: CSC384H5</p>", "S");
    const graph = buildRequisiteGraph([fall, spring]);
    expect(courseRequirements(fall, graph).prereq.root).toMatchObject({ type: "and", children: [{ type: "credits" }, { code: "CSC207H5" }] });
    expect(courseRequirements(spring, graph).prereq).toMatchObject({ root: { code: "CSC384H5" }, notes: ["Prerequisite: CSC384H5"] });
    expect(courseRequirements({ ...spring, notes: [] }, graph).prereq.root?.condition).toBe("review");
  });

  it("reads BIOC90H3's term-specific corequisites without requiring itself", () => {
    const bio = (term: string, list: string) => offering("BIOC90H3", "BIOB90H3", "",
      "In order to enroll in BIOC90H3, students must be concurrently enrolled in at least one of the following co-requisites [" + list + "].", term);
    const fall = bio("F", "BIOC12H3, BIOC20H3, BIOC32H3, or BIOC61H3");
    const spring = bio("S", "BIOC14H3, BIOC34H3, BIOC39H3, BIOC40H3, or BIOC54H3");
    const graph = buildRequisiteGraph([fall, spring]);
    const { coreq, prereq } = courseRequirements(spring, graph);
    expect(prereq.root).toMatchObject({ code: "BIOB90H3" });
    expect(evaluateReq(coreq.root, { BIOC12H3: 80 })).toBe("unmet");
    expect(evaluateReq(coreq.root, { BIOC54H3: 80 })).toBe("met");
    expect(coreq.notes[0]).toContain("concurrently");
  });

  it("keeps the extra credit on either route in FRE441H1's offering override", () => {
    const note = "As such, the recognized pre-requisites for this offering will be either FRE246H1 or FRE272H1, plus 1.0 credits from any 300-level FRE courses.";
    const { prereq } = read(offering("FRE441H1", "FRE246H1, 1.0 credit from 300-level French literature courses", "", note));
    expect(prereq.root).toMatchObject({ type: "and", children: [{ type: "or" }, { type: "credits" }] });
    expect(prereq.notes).toContain(note);
  });

  it("retains calendar restrictions and ignores timetable logistics", () => {
    const course = offering("CSCD90H3", "A minimum of 2.5 credits at the B-level or higher in CSC courses", "",
      "If tutorial sections exist, all students must enroll in a tutorial section.");
    course.cmCourseInfo!.note = "Restricted to students in the Entrepreneurship stream of the Specialist/Specialist Co-op programs in Computer Science.";
    const { prereq } = read(course);
    expect(prereq.root).toMatchObject({ type: "and", children: [{ type: "credits" }, { condition: "review" }] });
    expect(prereq.notes).toEqual([course.cmCourseInfo!.note]);
  });
});

describe("supplementary academic notes", () => {
  it("keeps an additional required course and a possible project condition, leaving advice alone", () => {
    const { prereq } = read(offering("CSC394H1",
      "9.0 credits including 2.0 credits in 200+ level CSC courses.<p>Note: individual projects may have additional prerequisite requirements set by the supervising faculty member.</p>"));
    expect(prereq.root).toMatchObject({ type: "and", children: [{ type: "credits" }, { condition: "review" }] });
    expect(prereq.confidence).toBe("partial");
    const required = read(offering("CSC200H1", "CSC148H1. Note: CSC165H1 is also required."));
    expect(collectCourseCodes(required.prereq.root)).toEqual(["CSC148H1", "CSC165H1"]);
    const advice = read(offering("CSC200H1", "CSC148H1. Note: CSC165H1 is recommended. Students may apply for a waiver."));
    expect(advice.prereq.root).toEqual({ type: "course", code: "CSC148H1" });
    expect(advice.permission).toBe(false);
  });

  it("recognizes campus-specific transfer pairs without requiring the courses they exclude", () => {
    const text = "Successful completion of (CHM135H1, CHM136H1)/CHM151Y1 NOTE: UTM students who have completed CHM110H5 (exclusion to CHM135H1) &amp; CHM242H5 (exclusion to CHM136H1) will be permitted to enrol in BCH210H1.";
    const { prereq, permission } = read(offering("BCH210H1", text));
    expect(permission).toBe(false);
    const transfer = nodes(prereq.root).find((node) => node.faculties?.includes("ERIN"));
    expect(collectCourseCodes(transfer!)).toEqual(["CHM110H5", "CHM242H5"]);
    expect(evaluateReq(transfer!, { CHM110H5: 70 })).toBe("unmet");
    expect(evaluateReq(transfer!, { CHM110H5: 70, CHM242H5: 70 })).toBe("met");
  });

  it("limits the explicit same-term exception to the course it names", () => {
    const raw = "(ECE355H1 and MIE286H1) or ECE302H1";
    const coreq = "ECE355H1 (can be taken at the same time as ECE537H1)";
    const { prereq } = read(offering("ECE537H1", raw, coreq));
    const companions = nodes(prereq.root).flatMap((item) => item.concurrentWith ?? []);
    expect(companions).toEqual([{ type: "course", code: "ECE355H1" }]);
    expect(evaluateReq(prereq.root, {})).toBe("unmet");
    expect(evaluateReq(prereq.root, { MIE286H1: 70 })).toBe("unknown");
    const ordinary = read(offering("ECE537H1", raw, "ECE355H1"));
    expect(nodes(ordinary.prereq.root).some((item) => item.concurrentWith)).toBe(false);
  });

  it("does not drop the approval attached to taking a prerequisite concurrently", () => {
    const course = offering("VPAB16H3", "VPAA10H3 and VPAA12H3");
    course.cmCourseInfo!.note = "VPAA12H3 may be taken as a co-requisite with the express permission of the instructor.";
    const { prereq, permission } = read(course);
    expect(permission).toBe(true);
    expect(prereq.root).toMatchObject({ type: "and", children: [
      { code: "VPAA10H3" },
      { type: "or", children: [{ code: "VPAA12H3" }, { type: "and", children: [
        { concurrentWith: { code: "VPAA12H3" } }, { condition: "permission" },
      ] }] },
    ] });
  });

  it("keeps each option in a timetable list together and stops at exclusions", () => {
    const notes = "<p>Prerequisites: STA256H5 and STA260H5 and one of the following:</p>" +
      "<ol><li>(MAT137H5 or MAT157H5) and (MAT139H5 or MAT159H5)</li><li>MAT337H5</li></ol>" +
      "<p>Exclusions: STA302H5</p><p>Recommended: MAT102H5</p>";
    const { prereq, recprep } = read(offering("STA312H5", "", "", notes));
    const required = { STA256H5: null, STA260H5: null };
    expect(evaluateReq(prereq.root, { ...required, MAT137H5: 80 })).toBe("unmet");
    expect(evaluateReq(prereq.root, { ...required, MAT137H5: 80, MAT159H5: 80 })).toBe("met");
    expect(evaluateReq(prereq.root, { ...required, MAT337H5: 80 })).toBe("met");
    expect(prereq.ruleCodes).not.toContain("STA302H5");
    expect(recprep.ruleCodes).toEqual(["MAT102H5"]);
  });

  it("keeps a department's GPA restriction on the listed courses only", () => {
    const note = "Students not in the program, including Minors in Economics, ARE REQUIRED to have a CGPA of 2.0 or better if they want to enroll in in MGEB02H3, MGEB06H3, and MGEC11H3.";
    expect(read(offering("MGEB02H3", "", "", note)).prereq.root?.condition).toBe("gpa");
    expect(read(offering("MGED50H3", "", "", note)).prereq.root).toBeNull();
  });
});
