#!/usr/bin/env python3
"""Builder of record for the shipped problem catalog: appends new problems to its
two halves, and the only generator for the java/cpp starterCode and harness fields.

Generates harnesses matching the existing byte-for-byte templates so every
language stays consistent, and computes expected test outputs from reference
solutions so the test cases can't drift from the intended answer.

Each problem is built as one dict and then split on write: the metadata goes to
src/data/problems.json (downloaded by every visitor) and the session-only fields
in RUNTIME_KEYS go to src/data/problem-runtime.json, keyed by problem id and
fetched only when a session opens.

To add a problem: pick the shape builder matching its signature, write a ref_*
reference solution beside the others, append a new.append(...) call at the bottom,
then run the script. Problems whose id already exists are skipped, so a re-run on an
unchanged catalog is a no-op that rewrites both files byte-for-byte identically -
which makes `git diff src/data/` the check that a new entry changed only what it
should.

Stdlib only; paths are resolved relative to this file, so it runs from anywhere.
Not imported by the app. Run manually: python3 scripts/add-problems.py
"""
import io
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PATH = os.path.join(ROOT, "src", "data", "problems.json")
RUNTIME_PATH = os.path.join(ROOT, "src", "data", "problem-runtime.json")
# Session-only fields, in the order they should appear in a run payload. Kept out of
# problems.json so the landing page does not download them.
RUNTIME_KEYS = ("starterCode", "harness", "testCases")

# ---- shared java/cpp helper snippets (verbatim from existing problems) ----
JAVA_L = (
    "    static String[] L() throws Exception {\n"
    "        String[] a = new String(System.in.readAllBytes()).split(\"\\n\", -1);\n"
    "        for (int i = 0; i < a.length; i++) if (a[i].endsWith(\"\\r\")) a[i] = a[i].substring(0, a[i].length() - 1);\n"
    "        return a;\n"
    "    }\n"
)
JAVA_PI = (
    "    static int[] pi(String s) {\n"
    "        int a = s.indexOf('['), b = s.lastIndexOf(']');\n"
    "        if (a >= 0 && b >= 0) s = s.substring(a + 1, b);\n"
    "        s = s.trim();\n"
    "        if (s.isEmpty()) return new int[0];\n"
    "        String[] p = s.split(\",\");\n"
    "        int[] r = new int[p.length];\n"
    "        for (int i = 0; i < p.length; i++) r[i] = Integer.parseInt(p[i].trim());\n"
    "        return r;\n"
    "    }\n"
)
JAVA_IA = (
    "    static String ia(int[] a) {\n"
    "        StringBuilder b = new StringBuilder(\"[\");\n"
    "        for (int i = 0; i < a.length; i++) { if (i > 0) b.append(','); b.append(a[i]); }\n"
    "        return b.append(']').toString();\n"
    "    }\n"
)
JAVA_SA = (
    "    static String sa(List<String> a) {\n"
    "        StringBuilder b = new StringBuilder(\"[\");\n"
    "        for (int i = 0; i < a.size(); i++) {\n"
    "            if (i > 0) b.append(',');\n"
    "            b.append('\"');\n"
    "            for (char c : a.get(i).toCharArray()) { if (c == '\\\\' || c == '\"') b.append('\\\\'); b.append(c); }\n"
    "            b.append('\"');\n"
    "        }\n"
    "        return b.append(']').toString();\n"
    "    }\n"
)
CPP_RL = (
    "\nstatic vector<string> RL(){string a((istreambuf_iterator<char>(cin)),istreambuf_iterator<char>());"
    "vector<string> r;string c;for(char ch:a){if(ch=='\\n'){if(!c.empty()&&c.back()=='\\r')c.pop_back();"
    "r.push_back(c);c.clear();}else c.push_back(ch);}if(!c.empty()&&c.back()=='\\r')c.pop_back();"
    "r.push_back(c);return r;}\n"
)
CPP_PI = (
    "static vector<int> PI(const string& s){string t;for(char c:s)t+=(c=='['||c==']'||c==',')?' ':c;"
    "vector<int> r;stringstream ss(t);int x;while(ss>>x)r.push_back(x);return r;}\n"
)
CPP_IA = (
    "static string IA(const vector<int>& a){string o=\"[\";for(size_t i=0;i<a.size();i++)"
    "{if(i)o+=\",\";o+=to_string(a[i]);}return o+\"]\";}\n"
)


CPP_SA = (
    "static string SA(const vector<string>& a){string o=\"[\";for(size_t i=0;i<a.size();i++)"
    "{if(i)o+=\",\";o+=\"\\\"\";for(char c:a[i]){if(c=='\\\\'||c=='\"')o+='\\\\';o+=c;}"
    "o+=\"\\\"\";}return o+\"]\";}\n"
)
JAVA_PG = (
    "    static int[][] pg(String s) {\n"
    "        List<int[]> rows = new ArrayList<>();\n"
    "        int d = 0, st = -1;\n"
    "        for (int i = 0; i < s.length(); i++) {\n"
    "            char c = s.charAt(i);\n"
    "            if (c == '[') { d++; if (d == 2) st = i; }\n"
    "            else if (c == ']') { if (d == 2) rows.add(pi(s.substring(st, i + 1))); d--; }\n"
    "        }\n"
    "        return rows.toArray(new int[0][]);\n"
    "    }\n"
)
CPP_PG = (
    "static vector<vector<int>> PG(const string& s){vector<vector<int>> r;int d=0;size_t st=0;"
    "for(size_t i=0;i<s.size();i++){char c=s[i];if(c=='['){d++;if(d==2)st=i;}"
    "else if(c==']'){if(d==2)r.push_back(PI(s.substr(st,i-st+1)));d--;}}return r;}\n"
)


def java_main(body):
    return "import java.util.*;\n\npublic class Main {\n" + body + "}\n"


def jarr(a):
    return "[" + ",".join(str(x) for x in a) + "]"


def jg(g):
    return "[" + ",".join(jarr(r) for r in g) + "]"


# ---------------------------------------------------------------- shape builders
def p_int_bool(id, title, difficulty, tags, desc, examples, constraints,
               fn_camel, fn_snake, param, cases):
    """single int -> boolean"""
    return {
        "id": id, "title": title, "difficulty": difficulty, "tags": tags,
        "description": desc, "examples": examples, "constraints": constraints,
        "starterCode": {
            "javascript": f"function {fn_camel}({param}) {{\n  // your code here\n}}\n",
            "typescript": f"function {fn_camel}({param}: number): boolean {{\n  // your code here\n  return false;\n}}\n",
            "python": f"def {fn_snake}({param}):\n    # your code here\n    pass\n",
            "java": f"class Solution {{\n    boolean {fn_camel}(int {param}) {{\n        // your code here (java.util.* is already imported)\n        return false;\n    }}\n}}\n",
            "cpp": f"#include <bits/stdc++.h>\nusing namespace std;\n\nbool {fn_camel}(int {param}) {{\n    // your code here\n    return false;\n}}\n",
        },
        "harness": {
            "javascript": f'const __{param} = parseInt(require("fs").readFileSync(0, "utf8").split("\\n")[0], 10);\nconsole.log({fn_camel}(__{param}));\n',
            "typescript": f'const __{param} = parseInt(require("fs").readFileSync(0, "utf8").split("\\n")[0], 10);\nconsole.log({fn_camel}(__{param}));\n',
            "python": f'import sys\n__{param} = int(sys.stdin.read().splitlines()[0])\nprint("true" if {fn_snake}(__{param}) else "false")\n',
            "java": java_main(JAVA_L + "    public static void main(String[] args) throws Exception {\n        String[] x = L();\n        Solution sol = new Solution();\n        System.out.println(sol." + fn_camel + "(Integer.parseInt(x[0].trim())));\n    }\n"),
            "cpp": CPP_RL + "int main(){\n    vector<string> x = RL();\n    int a0=stoi(x[0]);\n    cout << (" + fn_camel + "(a0) ? \"true\" : \"false\") << \"\\n\";\n    return 0;\n}\n",
        },
        "params": [{"name": param}],
        "testCases": cases,
    }


def p_int_int(id, title, difficulty, tags, desc, examples, constraints,
              fn_camel, fn_snake, param, cases):
    """single int -> int"""
    return {
        "id": id, "title": title, "difficulty": difficulty, "tags": tags,
        "description": desc, "examples": examples, "constraints": constraints,
        "starterCode": {
            "javascript": f"function {fn_camel}({param}) {{\n  // your code here\n}}\n",
            "typescript": f"function {fn_camel}({param}: number): number {{\n  // your code here\n  return 0;\n}}\n",
            "python": f"def {fn_snake}({param}):\n    # your code here\n    pass\n",
            "java": f"class Solution {{\n    int {fn_camel}(int {param}) {{\n        // your code here (java.util.* is already imported)\n        return 0;\n    }}\n}}\n",
            "cpp": f"#include <bits/stdc++.h>\nusing namespace std;\n\nint {fn_camel}(int {param}) {{\n    // your code here\n    return 0;\n}}\n",
        },
        "harness": {
            "javascript": f'const __{param} = parseInt(require("fs").readFileSync(0, "utf8").split("\\n")[0], 10);\nconsole.log({fn_camel}(__{param}));\n',
            "typescript": f'const __{param} = parseInt(require("fs").readFileSync(0, "utf8").split("\\n")[0], 10);\nconsole.log({fn_camel}(__{param}));\n',
            "python": f'import sys\n__{param} = int(sys.stdin.read().splitlines()[0])\nprint({fn_snake}(__{param}))\n',
            "java": java_main(JAVA_L + "    public static void main(String[] args) throws Exception {\n        String[] x = L();\n        Solution sol = new Solution();\n        System.out.println(sol." + fn_camel + "(Integer.parseInt(x[0].trim())));\n    }\n"),
            "cpp": CPP_RL + "int main(){\n    vector<string> x = RL();\n    int a0=stoi(x[0]);\n    cout << " + fn_camel + "(a0) << \"\\n\";\n    return 0;\n}\n",
        },
        "params": [{"name": param}],
        "testCases": cases,
    }


def p_intint_int(id, title, difficulty, tags, desc, examples, constraints,
                 fn_camel, fn_snake, a, b, cases):
    """(int, int) -> int, one value per line"""
    return {
        "id": id, "title": title, "difficulty": difficulty, "tags": tags,
        "description": desc, "examples": examples, "constraints": constraints,
        "starterCode": {
            "javascript": f"function {fn_camel}({a}, {b}) {{\n  // your code here\n}}\n",
            "typescript": f"function {fn_camel}({a}: number, {b}: number): number {{\n  // your code here\n  return 0;\n}}\n",
            "python": f"def {fn_snake}({a}, {b}):\n    # your code here\n    pass\n",
            "java": f"class Solution {{\n    int {fn_camel}(int {a}, int {b}) {{\n        // your code here (java.util.* is already imported)\n        return 0;\n    }}\n}}\n",
            "cpp": f"#include <bits/stdc++.h>\nusing namespace std;\n\nint {fn_camel}(int {a}, int {b}) {{\n    // your code here\n    return 0;\n}}\n",
        },
        "harness": {
            "javascript": f'const __l = require("fs").readFileSync(0, "utf8").split("\\n");\nconsole.log({fn_camel}(parseInt(__l[0], 10), parseInt(__l[1], 10)));\n',
            "typescript": f'const __l = require("fs").readFileSync(0, "utf8").split("\\n");\nconsole.log({fn_camel}(parseInt(__l[0], 10), parseInt(__l[1], 10)));\n',
            "python": f'import sys\n__l = sys.stdin.read().splitlines()\nprint({fn_snake}(int(__l[0]), int(__l[1])))\n',
            "java": java_main(JAVA_L + "    public static void main(String[] args) throws Exception {\n        String[] x = L();\n        Solution sol = new Solution();\n        System.out.println(sol." + fn_camel + "(Integer.parseInt(x[0].trim()), Integer.parseInt(x[1].trim())));\n    }\n"),
            "cpp": CPP_RL + "int main(){\n    vector<string> x = RL();\n    int a0=stoi(x[0]);int a1=stoi(x[1]);\n    cout << " + fn_camel + "(a0, a1) << \"\\n\";\n    return 0;\n}\n",
        },
        "params": [{"name": a}, {"name": b}],
        "testCases": cases,
    }


def p_str_int(id, title, difficulty, tags, desc, examples, constraints,
              fn_camel, fn_snake, param, cases):
    """single string -> int"""
    return {
        "id": id, "title": title, "difficulty": difficulty, "tags": tags,
        "description": desc, "examples": examples, "constraints": constraints,
        "starterCode": {
            "javascript": f"function {fn_camel}({param}) {{\n  // your code here\n}}\n",
            "typescript": f"function {fn_camel}({param}: string): number {{\n  // your code here\n  return 0;\n}}\n",
            "python": f"def {fn_snake}({param}):\n    # your code here\n    pass\n",
            "java": f"class Solution {{\n    int {fn_camel}(String {param}) {{\n        // your code here (java.util.* is already imported)\n        return 0;\n    }}\n}}\n",
            "cpp": f"#include <bits/stdc++.h>\nusing namespace std;\n\nint {fn_camel}(string {param}) {{\n    // your code here\n    return 0;\n}}\n",
        },
        "harness": {
            "javascript": f'const __{param} = require("fs").readFileSync(0, "utf8").split("\\n")[0];\nconsole.log({fn_camel}(__{param}));\n',
            "typescript": f'const __{param} = require("fs").readFileSync(0, "utf8").split("\\n")[0];\nconsole.log({fn_camel}(__{param}));\n',
            "python": f'import sys\n__lines = sys.stdin.read().splitlines()\n__{param} = __lines[0] if __lines else ""\nprint({fn_snake}(__{param}))\n',
            "java": java_main(JAVA_L + "    public static void main(String[] args) throws Exception {\n        String[] x = L();\n        Solution sol = new Solution();\n        System.out.println(sol." + fn_camel + "(x[0]));\n    }\n"),
            "cpp": CPP_RL + "int main(){\n    vector<string> x = RL();\n    string a0 = x.size() > 0 ? x[0] : \"\";\n    cout << " + fn_camel + "(a0) << \"\\n\";\n    return 0;\n}\n",
        },
        "params": [{"name": param, "quote": True}],
        "testCases": cases,
    }


def p_str_strarr(id, title, difficulty, tags, desc, examples, constraints,
                 fn_camel, fn_snake, param, cases, judge="exact"):
    """single string -> string[] (plain string line in, compact JSON array of strings out)

    `judge` is threaded through because this shape is typically set-valued (Letter
    Combinations, Word Break II): pass "unordered" to have the top-level items compared
    as a multiset. The key is omitted when it is "exact", matching how `harness` and
    `params` are handled, so exported files stay byte-identical to before.

    The java/cpp writers escape only backslash and double quote. That covers every answer
    this catalog's string problems produce (letters and digits); a problem whose answers
    can contain control characters needs a fuller JSON string writer.
    """
    return {
        "id": id, "title": title, "difficulty": difficulty, "tags": tags,
        "description": desc, "examples": examples, "constraints": constraints,
        "starterCode": {
            "javascript": f"function {fn_camel}({param}) {{\n  // your code here\n}}\n",
            "typescript": f"function {fn_camel}({param}: string): string[] {{\n  // your code here\n  return [];\n}}\n",
            "python": f"def {fn_snake}({param}):\n    # your code here\n    pass\n",
            "java": f"class Solution {{\n    List<String> {fn_camel}(String {param}) {{\n        // your code here (java.util.* is already imported)\n        return new ArrayList<>();\n    }}\n}}\n",
            "cpp": f"#include <bits/stdc++.h>\nusing namespace std;\n\nvector<string> {fn_camel}(string {param}) {{\n    // your code here\n    return {{}};\n}}\n",
        },
        "harness": {
            "javascript": f'const __{param} = require("fs").readFileSync(0, "utf8").split("\\n")[0];\nconsole.log(JSON.stringify({fn_camel}(__{param})));\n',
            "typescript": f'const __{param} = require("fs").readFileSync(0, "utf8").split("\\n")[0];\nconsole.log(JSON.stringify({fn_camel}(__{param})));\n',
            "python": f'import sys, json\n__lines = sys.stdin.read().splitlines()\n__{param} = __lines[0] if __lines else ""\nprint(json.dumps({fn_snake}(__{param}), separators=(",", ":")))\n',
            "java": java_main(JAVA_L + JAVA_SA + "    public static void main(String[] args) throws Exception {\n        String[] x = L();\n        Solution sol = new Solution();\n        System.out.println(sa(sol." + fn_camel + "(x[0])));\n    }\n"),
            "cpp": CPP_RL + CPP_SA + "int main(){\n    vector<string> x = RL();\n    string a0 = x.size() > 0 ? x[0] : \"\";\n    cout << SA(" + fn_camel + "(a0)) << \"\\n\";\n    return 0;\n}\n",
        },
        "params": [{"name": param, "quote": True}],
        **({"judge": judge} if judge != "exact" else {}),
        "testCases": cases,
    }


def p_arr_arr(id, title, difficulty, tags, desc, examples, constraints,
              fn_camel, fn_snake, param, cases):
    """int[] -> int[] (JSON array line in, compact JSON array out)"""
    return {
        "id": id, "title": title, "difficulty": difficulty, "tags": tags,
        "description": desc, "examples": examples, "constraints": constraints,
        "starterCode": {
            "javascript": f"function {fn_camel}({param}) {{\n  // your code here\n}}\n",
            "typescript": f"function {fn_camel}({param}: number[]): number[] {{\n  // your code here\n  return [];\n}}\n",
            "python": f"def {fn_snake}({param}):\n    # your code here\n    pass\n",
            "java": f"class Solution {{\n    int[] {fn_camel}(int[] {param}) {{\n        // your code here (java.util.* is already imported)\n        return new int[]{{}};\n    }}\n}}\n",
            "cpp": f"#include <bits/stdc++.h>\nusing namespace std;\n\nvector<int> {fn_camel}(vector<int>& {param}) {{\n    // your code here\n    return {{}};\n}}\n",
        },
        "harness": {
            "javascript": f'const __{param} = JSON.parse(require("fs").readFileSync(0, "utf8").split("\\n")[0]);\nconsole.log(JSON.stringify({fn_camel}(__{param})));\n',
            "typescript": f'const __{param} = JSON.parse(require("fs").readFileSync(0, "utf8").split("\\n")[0]);\nconsole.log(JSON.stringify({fn_camel}(__{param})));\n',
            "python": f'import sys, json\n__{param} = json.loads(sys.stdin.read().splitlines()[0])\nprint(json.dumps({fn_snake}(__{param}), separators=(",", ":")))\n',
            "java": java_main(JAVA_L + JAVA_PI + JAVA_IA + "    public static void main(String[] args) throws Exception {\n        String[] x = L();\n        Solution sol = new Solution();\n        System.out.println(ia(sol." + fn_camel + "(pi(x[0]))));\n    }\n"),
            "cpp": CPP_RL + CPP_PI + CPP_IA + "int main(){\n    vector<string> x = RL();\n    auto a0=PI(x[0]);\n    cout << IA(" + fn_camel + "(a0)) << \"\\n\";\n    return 0;\n}\n",
        },
        "params": [{"name": param}],
        "testCases": cases,
    }


def p_arrarr_arr(id, title, difficulty, tags, desc, examples, constraints,
                 fn_camel, fn_snake, a, b, cases):
    """(int[], int[]) -> int[] (two JSON array lines in, compact JSON array out)"""
    return {
        "id": id, "title": title, "difficulty": difficulty, "tags": tags,
        "description": desc, "examples": examples, "constraints": constraints,
        "starterCode": {
            "javascript": f"function {fn_camel}({a}, {b}) {{\n  // your code here\n}}\n",
            "typescript": f"function {fn_camel}({a}: number[], {b}: number[]): number[] {{\n  // your code here\n  return [];\n}}\n",
            "python": f"def {fn_snake}({a}, {b}):\n    # your code here\n    pass\n",
            "java": f"class Solution {{\n    int[] {fn_camel}(int[] {a}, int[] {b}) {{\n        // your code here (java.util.* is already imported)\n        return new int[]{{}};\n    }}\n}}\n",
            "cpp": f"#include <bits/stdc++.h>\nusing namespace std;\n\nvector<int> {fn_camel}(vector<int>& {a}, vector<int>& {b}) {{\n    // your code here\n    return {{}};\n}}\n",
        },
        "harness": {
            "javascript": f'const __l = require("fs").readFileSync(0, "utf8").split("\\n");\nconsole.log(JSON.stringify({fn_camel}(JSON.parse(__l[0]), JSON.parse(__l[1]))));\n',
            "typescript": f'const __l = require("fs").readFileSync(0, "utf8").split("\\n");\nconsole.log(JSON.stringify({fn_camel}(JSON.parse(__l[0]), JSON.parse(__l[1]))));\n',
            "python": f'import sys, json\n__l = sys.stdin.read().splitlines()\nprint(json.dumps({fn_snake}(json.loads(__l[0]), json.loads(__l[1])), separators=(",", ":")))\n',
            "java": java_main(JAVA_L + JAVA_PI + JAVA_IA + "    public static void main(String[] args) throws Exception {\n        String[] x = L();\n        Solution sol = new Solution();\n        System.out.println(ia(sol." + fn_camel + "(pi(x[0]), pi(x[1]))));\n    }\n"),
            "cpp": CPP_RL + CPP_PI + CPP_IA + "int main(){\n    vector<string> x = RL();\n    auto a0=PI(x[0]);auto a1=PI(x[1]);\n    cout << IA(" + fn_camel + "(a0, a1)) << \"\\n\";\n    return 0;\n}\n",
        },
        "params": [{"name": a}, {"name": b}],
        "testCases": cases,
    }


def p_arr_int(id, title, difficulty, tags, desc, examples, constraints,
              fn_camel, fn_snake, param, cases):
    """int[] -> int (JSON array line in, single int out)"""
    return {
        "id": id, "title": title, "difficulty": difficulty, "tags": tags,
        "description": desc, "examples": examples, "constraints": constraints,
        "starterCode": {
            "javascript": f"function {fn_camel}({param}) {{\n  // your code here\n}}\n",
            "typescript": f"function {fn_camel}({param}: number[]): number {{\n  // your code here\n  return 0;\n}}\n",
            "python": f"def {fn_snake}({param}):\n    # your code here\n    pass\n",
            "java": f"class Solution {{\n    int {fn_camel}(int[] {param}) {{\n        // your code here (java.util.* is already imported)\n        return 0;\n    }}\n}}\n",
            "cpp": f"#include <bits/stdc++.h>\nusing namespace std;\n\nint {fn_camel}(vector<int>& {param}) {{\n    // your code here\n    return 0;\n}}\n",
        },
        "harness": {
            "javascript": f'const __{param} = JSON.parse(require("fs").readFileSync(0, "utf8").split("\\n")[0]);\nconsole.log({fn_camel}(__{param}));\n',
            "typescript": f'const __{param} = JSON.parse(require("fs").readFileSync(0, "utf8").split("\\n")[0]);\nconsole.log({fn_camel}(__{param}));\n',
            "python": f'import sys, json\n__{param} = json.loads(sys.stdin.read().splitlines()[0])\nprint({fn_snake}(__{param}))\n',
            "java": java_main(JAVA_L + JAVA_PI + "    public static void main(String[] args) throws Exception {\n        String[] x = L();\n        Solution sol = new Solution();\n        System.out.println(sol." + fn_camel + "(pi(x[0])));\n    }\n"),
            "cpp": CPP_RL + CPP_PI + "int main(){\n    vector<string> x = RL();\n    auto a0=PI(x[0]);\n    cout << " + fn_camel + "(a0) << \"\\n\";\n    return 0;\n}\n",
        },
        "params": [{"name": param}],
        "testCases": cases,
    }


def p_arrint_int(id, title, difficulty, tags, desc, examples, constraints,
                 fn_camel, fn_snake, a, b, cases):
    """(int[], int) -> int (JSON array line then an int line, single int out)"""
    return {
        "id": id, "title": title, "difficulty": difficulty, "tags": tags,
        "description": desc, "examples": examples, "constraints": constraints,
        "starterCode": {
            "javascript": f"function {fn_camel}({a}, {b}) {{\n  // your code here\n}}\n",
            "typescript": f"function {fn_camel}({a}: number[], {b}: number): number {{\n  // your code here\n  return 0;\n}}\n",
            "python": f"def {fn_snake}({a}, {b}):\n    # your code here\n    pass\n",
            "java": f"class Solution {{\n    int {fn_camel}(int[] {a}, int {b}) {{\n        // your code here (java.util.* is already imported)\n        return 0;\n    }}\n}}\n",
            "cpp": f"#include <bits/stdc++.h>\nusing namespace std;\n\nint {fn_camel}(vector<int>& {a}, int {b}) {{\n    // your code here\n    return 0;\n}}\n",
        },
        "harness": {
            "javascript": f'const __l = require("fs").readFileSync(0, "utf8").split("\\n");\nconsole.log({fn_camel}(JSON.parse(__l[0]), parseInt(__l[1], 10)));\n',
            "typescript": f'const __l = require("fs").readFileSync(0, "utf8").split("\\n");\nconsole.log({fn_camel}(JSON.parse(__l[0]), parseInt(__l[1], 10)));\n',
            "python": f'import sys, json\n__l = sys.stdin.read().splitlines()\nprint({fn_snake}(json.loads(__l[0]), int(__l[1])))\n',
            "java": java_main(JAVA_L + JAVA_PI + "    public static void main(String[] args) throws Exception {\n        String[] x = L();\n        Solution sol = new Solution();\n        System.out.println(sol." + fn_camel + "(pi(x[0]), Integer.parseInt(x[1].trim())));\n    }\n"),
            "cpp": CPP_RL + CPP_PI + "int main(){\n    vector<string> x = RL();\n    auto a0=PI(x[0]);int a1=stoi(x[1]);\n    cout << " + fn_camel + "(a0, a1) << \"\\n\";\n    return 0;\n}\n",
        },
        "params": [{"name": a}, {"name": b}],
        "testCases": cases,
    }


def p_grid_int(id, title, difficulty, tags, desc, examples, constraints,
               fn_camel, fn_snake, param, cases):
    """int[][] -> int (one JSON 2D-array line in, single int out)"""
    return {
        "id": id, "title": title, "difficulty": difficulty, "tags": tags,
        "description": desc, "examples": examples, "constraints": constraints,
        "starterCode": {
            "javascript": f"function {fn_camel}({param}) {{\n  // your code here\n}}\n",
            "typescript": f"function {fn_camel}({param}: number[][]): number {{\n  // your code here\n  return 0;\n}}\n",
            "python": f"def {fn_snake}({param}):\n    # your code here\n    pass\n",
            "java": f"class Solution {{\n    int {fn_camel}(int[][] {param}) {{\n        // your code here (java.util.* is already imported)\n        return 0;\n    }}\n}}\n",
            "cpp": f"#include <bits/stdc++.h>\nusing namespace std;\n\nint {fn_camel}(vector<vector<int>>& {param}) {{\n    // your code here\n    return 0;\n}}\n",
        },
        "harness": {
            "javascript": f'const __{param} = JSON.parse(require("fs").readFileSync(0, "utf8").split("\\n")[0]);\nconsole.log({fn_camel}(__{param}));\n',
            "typescript": f'const __{param} = JSON.parse(require("fs").readFileSync(0, "utf8").split("\\n")[0]);\nconsole.log({fn_camel}(__{param}));\n',
            "python": f'import sys, json\n__{param} = json.loads(sys.stdin.read().splitlines()[0])\nprint({fn_snake}(__{param}))\n',
            "java": java_main(JAVA_L + JAVA_PI + JAVA_PG + "    public static void main(String[] args) throws Exception {\n        String[] x = L();\n        Solution sol = new Solution();\n        System.out.println(sol." + fn_camel + "(pg(x[0])));\n    }\n"),
            "cpp": CPP_RL + CPP_PI + CPP_PG + "int main(){\n    vector<string> x = RL();\n    auto a0=PG(x[0]);\n    cout << " + fn_camel + "(a0) << \"\\n\";\n    return 0;\n}\n",
        },
        "params": [{"name": param}],
        "testCases": cases,
    }


def p_intgrid_bool(id, title, difficulty, tags, desc, examples, constraints,
                   fn_camel, fn_snake, a, b, cases):
    """(int, int[][]) -> boolean (an int line then a JSON 2D-array line)"""
    return {
        "id": id, "title": title, "difficulty": difficulty, "tags": tags,
        "description": desc, "examples": examples, "constraints": constraints,
        "starterCode": {
            "javascript": f"function {fn_camel}({a}, {b}) {{\n  // your code here\n}}\n",
            "typescript": f"function {fn_camel}({a}: number, {b}: number[][]): boolean {{\n  // your code here\n  return false;\n}}\n",
            "python": f"def {fn_snake}({a}, {b}):\n    # your code here\n    pass\n",
            "java": f"class Solution {{\n    boolean {fn_camel}(int {a}, int[][] {b}) {{\n        // your code here (java.util.* is already imported)\n        return false;\n    }}\n}}\n",
            "cpp": f"#include <bits/stdc++.h>\nusing namespace std;\n\nbool {fn_camel}(int {a}, vector<vector<int>>& {b}) {{\n    // your code here\n    return false;\n}}\n",
        },
        "harness": {
            "javascript": f'const __l = require("fs").readFileSync(0, "utf8").split("\\n");\nconsole.log({fn_camel}(parseInt(__l[0], 10), JSON.parse(__l[1])));\n',
            "typescript": f'const __l = require("fs").readFileSync(0, "utf8").split("\\n");\nconsole.log({fn_camel}(parseInt(__l[0], 10), JSON.parse(__l[1])));\n',
            "python": f'import sys, json\n__l = sys.stdin.read().splitlines()\nprint("true" if {fn_snake}(int(__l[0]), json.loads(__l[1])) else "false")\n',
            "java": java_main(JAVA_L + JAVA_PI + JAVA_PG + "    public static void main(String[] args) throws Exception {\n        String[] x = L();\n        Solution sol = new Solution();\n        System.out.println(sol." + fn_camel + "(Integer.parseInt(x[0].trim()), pg(x[1])));\n    }\n"),
            "cpp": CPP_RL + CPP_PI + CPP_PG + "int main(){\n    vector<string> x = RL();\n    int a0=stoi(x[0]);auto a1=PG(x[1]);\n    cout << (" + fn_camel + "(a0, a1) ? \"true\" : \"false\") << \"\\n\";\n    return 0;\n}\n",
        },
        "params": [{"name": a}, {"name": b}],
        "testCases": cases,
    }


def p_strstr_int(id, title, difficulty, tags, desc, examples, constraints,
                 fn_camel, fn_snake, a, b, cases):
    """(string, string) -> int (one string per line, single int out)"""
    return {
        "id": id, "title": title, "difficulty": difficulty, "tags": tags,
        "description": desc, "examples": examples, "constraints": constraints,
        "starterCode": {
            "javascript": f"function {fn_camel}({a}, {b}) {{\n  // your code here\n}}\n",
            "typescript": f"function {fn_camel}({a}: string, {b}: string): number {{\n  // your code here\n  return 0;\n}}\n",
            "python": f"def {fn_snake}({a}, {b}):\n    # your code here\n    pass\n",
            "java": f"class Solution {{\n    int {fn_camel}(String {a}, String {b}) {{\n        // your code here (java.util.* is already imported)\n        return 0;\n    }}\n}}\n",
            "cpp": f"#include <bits/stdc++.h>\nusing namespace std;\n\nint {fn_camel}(string {a}, string {b}) {{\n    // your code here\n    return 0;\n}}\n",
        },
        "harness": {
            "javascript": f'const __lines = require("fs").readFileSync(0, "utf8").split("\\n");\nconsole.log({fn_camel}(__lines[0], __lines[1]));\n',
            "typescript": f'const __lines = require("fs").readFileSync(0, "utf8").split("\\n");\nconsole.log({fn_camel}(__lines[0], __lines[1]));\n',
            "python": f'import sys\n__lines = sys.stdin.read().splitlines()\nprint({fn_snake}(__lines[0], __lines[1]))\n',
            "java": java_main(JAVA_L + "    public static void main(String[] args) throws Exception {\n        String[] x = L();\n        Solution sol = new Solution();\n        System.out.println(sol." + fn_camel + "(x[0], x[1]));\n    }\n"),
            "cpp": CPP_RL + "int main(){\n    vector<string> x = RL();\n    cout << " + fn_camel + "(x[0], x[1]) << \"\\n\";\n    return 0;\n}\n",
        },
        "params": [{"name": a, "quote": True}, {"name": b, "quote": True}],
        "testCases": cases,
    }


def p_strint_int(id, title, difficulty, tags, desc, examples, constraints,
                 fn_camel, fn_snake, a, b, cases):
    """(string, int) -> int (a string line then an int line, single int out)"""
    return {
        "id": id, "title": title, "difficulty": difficulty, "tags": tags,
        "description": desc, "examples": examples, "constraints": constraints,
        "starterCode": {
            "javascript": f"function {fn_camel}({a}, {b}) {{\n  // your code here\n}}\n",
            "typescript": f"function {fn_camel}({a}: string, {b}: number): number {{\n  // your code here\n  return 0;\n}}\n",
            "python": f"def {fn_snake}({a}, {b}):\n    # your code here\n    pass\n",
            "java": f"class Solution {{\n    int {fn_camel}(String {a}, int {b}) {{\n        // your code here (java.util.* is already imported)\n        return 0;\n    }}\n}}\n",
            "cpp": f"#include <bits/stdc++.h>\nusing namespace std;\n\nint {fn_camel}(string {a}, int {b}) {{\n    // your code here\n    return 0;\n}}\n",
        },
        "harness": {
            "javascript": f'const __l = require("fs").readFileSync(0, "utf8").split("\\n");\nconsole.log({fn_camel}(__l[0], parseInt(__l[1], 10)));\n',
            "typescript": f'const __l = require("fs").readFileSync(0, "utf8").split("\\n");\nconsole.log({fn_camel}(__l[0], parseInt(__l[1], 10)));\n',
            "python": f'import sys\n__l = sys.stdin.read().splitlines()\nprint({fn_snake}(__l[0], int(__l[1])))\n',
            "java": java_main(JAVA_L + "    public static void main(String[] args) throws Exception {\n        String[] x = L();\n        Solution sol = new Solution();\n        System.out.println(sol." + fn_camel + "(x[0], Integer.parseInt(x[1].trim())));\n    }\n"),
            "cpp": CPP_RL + "int main(){\n    vector<string> x = RL();\n    cout << " + fn_camel + "(x[0], stoi(x[1])) << \"\\n\";\n    return 0;\n}\n",
        },
        "params": [{"name": a, "quote": True}, {"name": b}],
        "testCases": cases,
    }


def p_grid_bool(id, title, difficulty, tags, desc, examples, constraints,
                fn_camel, fn_snake, param, cases):
    """int[][] -> boolean (one JSON 2D-array line in, 'true'/'false' out)"""
    return {
        "id": id, "title": title, "difficulty": difficulty, "tags": tags,
        "description": desc, "examples": examples, "constraints": constraints,
        "starterCode": {
            "javascript": f"function {fn_camel}({param}) {{\n  // your code here\n}}\n",
            "typescript": f"function {fn_camel}({param}: number[][]): boolean {{\n  // your code here\n  return false;\n}}\n",
            "python": f"def {fn_snake}({param}):\n    # your code here\n    pass\n",
            "java": f"class Solution {{\n    boolean {fn_camel}(int[][] {param}) {{\n        // your code here (java.util.* is already imported)\n        return false;\n    }}\n}}\n",
            "cpp": f"#include <bits/stdc++.h>\nusing namespace std;\n\nbool {fn_camel}(vector<vector<int>>& {param}) {{\n    // your code here\n    return false;\n}}\n",
        },
        "harness": {
            "javascript": f'const __{param} = JSON.parse(require("fs").readFileSync(0, "utf8").split("\\n")[0]);\nconsole.log({fn_camel}(__{param}));\n',
            "typescript": f'const __{param} = JSON.parse(require("fs").readFileSync(0, "utf8").split("\\n")[0]);\nconsole.log({fn_camel}(__{param}));\n',
            "python": f'import sys, json\n__{param} = json.loads(sys.stdin.read().splitlines()[0])\nprint("true" if {fn_snake}(__{param}) else "false")\n',
            "java": java_main(JAVA_L + JAVA_PI + JAVA_PG + "    public static void main(String[] args) throws Exception {\n        String[] x = L();\n        Solution sol = new Solution();\n        System.out.println(sol." + fn_camel + "(pg(x[0])));\n    }\n"),
            "cpp": CPP_RL + CPP_PI + CPP_PG + "int main(){\n    vector<string> x = RL();\n    auto a0=PG(x[0]);\n    cout << (" + fn_camel + "(a0) ? \"true\" : \"false\") << \"\\n\";\n    return 0;\n}\n",
        },
        "params": [{"name": param}],
        "testCases": cases,
    }


def p_gridintint_int(id, title, difficulty, tags, desc, examples, constraints,
                     fn_camel, fn_snake, a, b, c, cases):
    """(int[][], int, int) -> int (a JSON 2D-array line then two int lines)"""
    return {
        "id": id, "title": title, "difficulty": difficulty, "tags": tags,
        "description": desc, "examples": examples, "constraints": constraints,
        "starterCode": {
            "javascript": f"function {fn_camel}({a}, {b}, {c}) {{\n  // your code here\n}}\n",
            "typescript": f"function {fn_camel}({a}: number[][], {b}: number, {c}: number): number {{\n  // your code here\n  return 0;\n}}\n",
            "python": f"def {fn_snake}({a}, {b}, {c}):\n    # your code here\n    pass\n",
            "java": f"class Solution {{\n    int {fn_camel}(int[][] {a}, int {b}, int {c}) {{\n        // your code here (java.util.* is already imported)\n        return 0;\n    }}\n}}\n",
            "cpp": f"#include <bits/stdc++.h>\nusing namespace std;\n\nint {fn_camel}(vector<vector<int>>& {a}, int {b}, int {c}) {{\n    // your code here\n    return 0;\n}}\n",
        },
        "harness": {
            "javascript": f'const __l = require("fs").readFileSync(0, "utf8").split("\\n");\nconsole.log({fn_camel}(JSON.parse(__l[0]), parseInt(__l[1], 10), parseInt(__l[2], 10)));\n',
            "typescript": f'const __l = require("fs").readFileSync(0, "utf8").split("\\n");\nconsole.log({fn_camel}(JSON.parse(__l[0]), parseInt(__l[1], 10), parseInt(__l[2], 10)));\n',
            "python": f'import sys, json\n__l = sys.stdin.read().splitlines()\nprint({fn_snake}(json.loads(__l[0]), int(__l[1]), int(__l[2])))\n',
            "java": java_main(JAVA_L + JAVA_PI + JAVA_PG + "    public static void main(String[] args) throws Exception {\n        String[] x = L();\n        Solution sol = new Solution();\n        System.out.println(sol." + fn_camel + "(pg(x[0]), Integer.parseInt(x[1].trim()), Integer.parseInt(x[2].trim())));\n    }\n"),
            "cpp": CPP_RL + CPP_PI + CPP_PG + "int main(){\n    vector<string> x = RL();\n    auto a0=PG(x[0]);int a1=stoi(x[1]);int a2=stoi(x[2]);\n    cout << " + fn_camel + "(a0, a1, a2) << \"\\n\";\n    return 0;\n}\n",
        },
        "params": [{"name": a}, {"name": b}, {"name": c}],
        "testCases": cases,
    }


# ---------------------------------------------------------------- reference solns
def ref_is_palindrome(x):
    return str(x) == str(x)[::-1]


def ref_hamming(x, y):
    return bin(x ^ y).count("1")


def ref_title_to_number(s):
    n = 0
    for c in s:
        n = n * 26 + (ord(c) - ord("A") + 1)
    return n


def ref_my_sqrt(x):
    r = int(x ** 0.5)
    while (r + 1) * (r + 1) <= x:
        r += 1
    while r * r > x:
        r -= 1
    return r


def ref_disappeared(nums):
    s = set(nums)
    return [i for i in range(1, len(nums) + 1) if i not in s]


def ref_intersection(a, b):
    return sorted(set(a) & set(b))


def ref_power_of_three(n):
    # 1162261467 == 3^19, the largest power of three within a 32-bit int
    return n > 0 and 1162261467 % n == 0


def ref_ugly(n):
    if n <= 0:
        return False
    for p in (2, 3, 5):
        while n % p == 0:
            n //= p
    return n == 1


def ref_arrange_coins(n):
    k = 0
    while (k + 1) * (k + 2) // 2 <= n:
        k += 1
    return k


def ref_gcd(a, b):
    while b:
        a, b = b, a % b
    return a


def ref_first_uniq(s):
    counts = {}
    for c in s:
        counts[c] = counts.get(c, 0) + 1
    for i, c in enumerate(s):
        if counts[c] == 1:
            return i
    return -1


def ref_running_sum(nums):
    out, total = [], 0
    for x in nums:
        total += x
        out.append(total)
    return out


def ref_happy(n):
    seen = set()
    while n != 1 and n not in seen:
        seen.add(n)
        n = sum(int(d) ** 2 for d in str(n))
    return n == 1


def ref_perfect(n):
    if n <= 1:
        return False
    total = 1
    d = 2
    while d * d <= n:
        if n % d == 0:
            total += d
            if d != n // d:
                total += n // d
        d += 1
    return total == n


def ref_power_of_four(n):
    return n > 0 and (n & (n - 1)) == 0 and (n & 0x55555555) != 0


def ref_trailing_zeroes(n):
    count = 0
    p = 5
    while p <= n:
        count += n // p
        p *= 5
    return count


def ref_count_odds(low, high):
    return (high + 1) // 2 - low // 2


def ref_get_sum(a, b):
    return a + b


def ref_array_partition(nums):
    return sum(sorted(nums)[::2])


def ref_max_product_two(nums):
    a, b = sorted(nums)[-2:]
    return (a - 1) * (b - 1)


def ref_candy(ratings):
    n = len(ratings)
    c = [1] * n
    for i in range(1, n):
        if ratings[i] > ratings[i - 1]:
            c[i] = c[i - 1] + 1
    for i in range(n - 2, -1, -1):
        if ratings[i] > ratings[i + 1]:
            c[i] = max(c[i], c[i + 1] + 1)
    return sum(c)


def ref_max_profit_iii(prices):
    b1 = b2 = float("-inf")
    s1 = s2 = 0
    for p in prices:
        b1 = max(b1, -p)
        s1 = max(s1, b1 + p)
        b2 = max(b2, s1 - p)
        s2 = max(s2, b2 + p)
    return s2


def ref_maximum_gap(nums):
    if len(nums) < 2:
        return 0
    s = sorted(nums)
    return max(s[i + 1] - s[i] for i in range(len(s) - 1))


def ref_count_smaller(nums):
    import bisect
    res = [0] * len(nums)
    seen = []
    for i in range(len(nums) - 1, -1, -1):
        pos = bisect.bisect_left(seen, nums[i])
        res[i] = pos
        seen.insert(pos, nums[i])
    return res


def ref_longest_valid_parentheses(s):
    best = 0
    stack = [-1]
    for i, ch in enumerate(s):
        if ch == "(":
            stack.append(i)
        else:
            stack.pop()
            if not stack:
                stack.append(i)
            else:
                best = max(best, i - stack[-1])
    return best


def ref_split_array(nums, k):
    def feasible(cap):
        parts, cur = 1, 0
        for n in nums:
            if cur + n > cap:
                parts += 1
                cur = n
            else:
                cur += n
        return parts <= k

    lo, hi = max(nums), sum(nums)
    while lo < hi:
        mid = (lo + hi) // 2
        if feasible(mid):
            hi = mid
        else:
            lo = mid + 1
    return lo


def ref_count_digit_one(n):
    if n <= 0:
        return 0
    total = 0
    p = 1
    while p <= n:
        high, cur, low = n // (p * 10), (n // p) % 10, n % p
        if cur == 0:
            total += high * p
        elif cur == 1:
            total += high * p + low + 1
        else:
            total += (high + 1) * p
        p *= 10
    return total


def ref_super_egg_drop(k, n):
    dp = [0] * (k + 1)
    moves = 0
    while dp[k] < n:
        moves += 1
        for i in range(k, 0, -1):
            dp[i] = dp[i] + dp[i - 1] + 1
    return moves


def ref_min_path_sum(grid):
    m, n = len(grid), len(grid[0])
    dp = [0] * n
    for i in range(m):
        for j in range(n):
            if i == 0 and j == 0:
                dp[j] = grid[0][0]
            elif i == 0:
                dp[j] = dp[j - 1] + grid[i][j]
            elif j == 0:
                dp[j] = dp[j] + grid[i][j]
            else:
                dp[j] = min(dp[j], dp[j - 1]) + grid[i][j]
    return dp[n - 1]


def ref_find_circle_num(is_connected):
    n = len(is_connected)
    parent = list(range(n))

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    count = n
    for i in range(n):
        for j in range(i + 1, n):
            if is_connected[i][j]:
                a, b = find(i), find(j)
                if a != b:
                    parent[a] = b
                    count -= 1
    return count


def ref_unique_paths_iii(grid):
    m, n = len(grid), len(grid[0])
    todo = 0
    sr = sc = 0
    for i in range(m):
        for j in range(n):
            if grid[i][j] != -1:
                todo += 1
            if grid[i][j] == 1:
                sr, sc = i, j
    seen = [[False] * n for _ in range(m)]
    ans = [0]

    def dfs(r, c, remaining):
        if grid[r][c] == 2:
            if remaining == 0:
                ans[0] += 1
            return
        for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nr, nc = r + dr, c + dc
            if 0 <= nr < m and 0 <= nc < n and not seen[nr][nc] and grid[nr][nc] != -1:
                seen[nr][nc] = True
                dfs(nr, nc, remaining - 1)
                seen[nr][nc] = False

    seen[sr][sc] = True
    dfs(sr, sc, todo - 1)
    return ans[0]


def ref_can_finish(num_courses, prerequisites):
    adj = [[] for _ in range(num_courses)]
    indeg = [0] * num_courses
    for a, b in prerequisites:
        adj[b].append(a)
        indeg[a] += 1
    queue = [i for i in range(num_courses) if indeg[i] == 0]
    done = 0
    while queue:
        u = queue.pop()
        done += 1
        for v in adj[u]:
            indeg[v] -= 1
            if indeg[v] == 0:
                queue.append(v)
    return done == num_courses


def ref_min_sub_array_len(nums, target):
    n = len(nums)
    best = n + 1
    left = 0
    total = 0
    for right in range(n):
        total += nums[right]
        while total >= target:
            if right - left + 1 < best:
                best = right - left + 1
            total -= nums[left]
            left += 1
    return 0 if best == n + 1 else best


def ref_longest_common_subsequence(text1, text2):
    m, n = len(text1), len(text2)
    prev = [0] * (n + 1)
    for i in range(1, m + 1):
        cur = [0] * (n + 1)
        for j in range(1, n + 1):
            if text1[i - 1] == text2[j - 1]:
                cur[j] = prev[j - 1] + 1
            else:
                cur[j] = prev[j] if prev[j] >= cur[j - 1] else cur[j - 1]
        prev = cur
    return prev[n]


def ref_character_replacement(s, k):
    counts = {}
    best = 0
    max_freq = 0
    left = 0
    for right in range(len(s)):
        c = s[right]
        counts[c] = counts.get(c, 0) + 1
        if counts[c] > max_freq:
            max_freq = counts[c]
        while right - left + 1 - max_freq > k:
            counts[s[left]] -= 1
            left += 1
            max_freq = max(counts.values()) if counts else 0
        if right - left + 1 > best:
            best = right - left + 1
    return best


def ref_oranges_rotting(grid):
    rows = len(grid)
    cols = len(grid[0]) if rows else 0
    queue = []
    fresh = 0
    for r in range(rows):
        for c in range(cols):
            if grid[r][c] == 2:
                queue.append((r, c))
            elif grid[r][c] == 1:
                fresh += 1
    if fresh == 0:
        return 0
    seen = [[grid[r][c] == 2 for c in range(cols)] for r in range(rows)]
    minutes = 0
    while queue and fresh:
        nxt = []
        for r, c in queue:
            for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                nr, nc = r + dr, c + dc
                if 0 <= nr < rows and 0 <= nc < cols and not seen[nr][nc] and grid[nr][nc] == 1:
                    seen[nr][nc] = True
                    fresh -= 1
                    nxt.append((nr, nc))
        if nxt:
            minutes += 1
        queue = nxt
    return -1 if fresh else minutes


def ref_max_area_of_island(grid):
    rows = len(grid)
    cols = len(grid[0]) if rows else 0
    seen = [[False] * cols for _ in range(rows)]
    best = 0
    for r in range(rows):
        for c in range(cols):
            if grid[r][c] != 1 or seen[r][c]:
                continue
            seen[r][c] = True
            stack = [(r, c)]
            area = 0
            while stack:
                cr, cc = stack.pop()
                area += 1
                for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    nr, nc = cr + dr, cc + dc
                    if 0 <= nr < rows and 0 <= nc < cols and grid[nr][nc] == 1 and not seen[nr][nc]:
                        seen[nr][nc] = True
                        stack.append((nr, nc))
            if area > best:
                best = area
    return best


def ref_length_of_lis(nums):
    tails = []
    for x in nums:
        lo, hi = 0, len(tails)
        while lo < hi:
            mid = (lo + hi) // 2
            if tails[mid] < x:
                lo = mid + 1
            else:
                hi = mid
        if lo == len(tails):
            tails.append(x)
        else:
            tails[lo] = x
    return len(tails)


def ref_last_stone_weight(stones):
    order = sorted(stones)
    while len(order) > 1:
        y = order.pop()
        x = order.pop()
        if y != x:
            d = y - x
            lo, hi = 0, len(order)
            while lo < hi:
                mid = (lo + hi) // 2
                if order[mid] < d:
                    lo = mid + 1
                else:
                    hi = mid
            order.insert(lo, d)
    return order[0] if order else 0


def ref_num_distinct(s, t):
    n = len(t)
    dp = [0] * (n + 1)
    dp[0] = 1
    for ch in s:
        for j in range(n, 0, -1):
            if t[j - 1] == ch:
                dp[j] += dp[j - 1]
    return dp[n]


def ref_longest_increasing_path(matrix):
    rows = len(matrix)
    cols = len(matrix[0]) if rows else 0
    if rows == 0 or cols == 0:
        return 0
    memo = [[0] * cols for _ in range(rows)]

    def walk(r, c):
        if memo[r][c]:
            return memo[r][c]
        best = 1
        for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nr, nc = r + dr, c + dc
            if 0 <= nr < rows and 0 <= nc < cols and matrix[nr][nc] > matrix[r][c]:
                length = 1 + walk(nr, nc)
                if length > best:
                    best = length
        memo[r][c] = best
        return best

    return max(walk(r, c) for r in range(rows) for c in range(cols))


def ref_network_delay_time(times, n, k):
    INF = float("inf")
    adj = [[] for _ in range(n + 1)]
    for edge in times:
        adj[edge[0]].append((edge[1], edge[2]))
    dist = [INF] * (n + 1)
    dist[k] = 0
    done = [False] * (n + 1)
    for _ in range(n):
        u = -1
        for i in range(1, n + 1):
            if not done[i] and dist[i] != INF and (u == -1 or dist[i] < dist[u]):
                u = i
        if u == -1:
            break
        done[u] = True
        for v, w in adj[u]:
            if dist[u] + w < dist[v]:
                dist[v] = dist[u] + w
    best = 0
    for i in range(1, n + 1):
        if dist[i] == INF:
            return -1
        if dist[i] > best:
            best = dist[i]
    return best


def ref_is_bipartite(graph):
    n = len(graph)
    color = [0] * n
    for s in range(n):
        if color[s] != 0:
            continue
        color[s] = 1
        queue = [s]
        while queue:
            nxt = []
            for u in queue:
                for v in graph[u]:
                    if color[v] == 0:
                        color[v] = -color[u]
                        nxt.append(v)
                    elif color[v] == color[u]:
                        return False
            queue = nxt
    return True


def ref_letter_combinations(digits):
    if not digits:
        return []
    pad = {"2": "abc", "3": "def", "4": "ghi", "5": "jkl",
           "6": "mno", "7": "pqrs", "8": "tuv", "9": "wxyz"}
    out = [""]
    for d in digits:
        out = [prefix + ch for prefix in out for ch in pad[d]]
    return out


def cases_from(inputs, ref, fmt):
    out = []
    for name, args in inputs:
        stdin, exp = fmt(args, ref(*args))
        out.append({"name": name, "stdin": stdin, "expectedStdout": exp})
    return out


new = []

# 1) palindrome-number : int -> bool
new.append(p_int_bool(
    "palindrome-number", "Palindrome Number", "easy", ["math"],
    "Given an integer x, return true if x reads the same backward as forward.\n\nNegative numbers are never palindromes because of the leading minus sign.\n\nInput: a single integer.\nOutput: 'true' or 'false'.",
    [
        {"input": "x = 121", "output": "true"},
        {"input": "x = -121", "output": "false", "explanation": "From left to right it reads -121; from right to left it reads 121-."},
        {"input": "x = 10", "output": "false"},
    ],
    ["-2^31 <= x <= 2^31 - 1"],
    "isPalindrome", "is_palindrome", "x",
    cases_from(
        [("positive palindrome", (121,)), ("negative", (-121,)), ("trailing zero", (10,)), ("zero", (0,)), ("even length", (1221,))],
        ref_is_palindrome, lambda a, r: (f"{a[0]}\n", "true" if r else "false"),
    ),
))

# 2) hamming-distance : (int,int) -> int
new.append(p_intint_int(
    "hamming-distance", "Hamming Distance", "easy", ["bit-manipulation"],
    "The Hamming distance between two integers is the number of bit positions at which the corresponding bits are different.\n\nGiven two integers x and y, return their Hamming distance.\n\nInput: line 1 is x; line 2 is y.\nOutput: the Hamming distance.",
    [
        {"input": "x = 1, y = 4", "output": "2", "explanation": "1 = 0001, 4 = 0100; they differ in two positions."},
        {"input": "x = 3, y = 1", "output": "1"},
    ],
    ["0 <= x, y <= 2^31 - 1"],
    "hammingDistance", "hamming_distance", "x", "y",
    cases_from(
        [("one and four", (1, 4)), ("three and one", (3, 1)), ("both zero", (0, 0)), ("four and fourteen", (4, 14)), ("seven and zero", (7, 0))],
        ref_hamming, lambda a, r: (f"{a[0]}\n{a[1]}\n", str(r)),
    ),
))

# 3) excel-sheet-column-number : str -> int
new.append(p_str_int(
    "excel-sheet-column-number", "Excel Sheet Column Number", "easy", ["string", "math"],
    "Given a string columnTitle that represents the column title as it appears in an Excel sheet, return its corresponding column number.\n\nFor example: A -> 1, B -> 2, ..., Z -> 26, AA -> 27, AB -> 28, and so on.\n\nInput: the column title (uppercase letters).\nOutput: the column number.",
    [
        {"input": 'columnTitle = "A"', "output": "1"},
        {"input": 'columnTitle = "AB"', "output": "28"},
        {"input": 'columnTitle = "ZY"', "output": "701"},
    ],
    ["1 <= columnTitle.length <= 7", "columnTitle consists only of uppercase English letters.", 'columnTitle is in the range ["A", "FXSHRXW"].'],
    "titleToNumber", "title_to_number", "columnTitle",
    cases_from(
        [("single A", ("A",)), ("AB", ("AB",)), ("ZY", ("ZY",)), ("single Z", ("Z",)), ("AAA", ("AAA",))],
        ref_title_to_number, lambda a, r: (f"{a[0]}\n", str(r)),
    ),
))

# 4) sqrtx : int -> int
new.append(p_int_int(
    "sqrtx", "Sqrt(x)", "easy", ["math", "binary-search"],
    "Given a non-negative integer x, return the square root of x rounded down to the nearest integer.\n\nYou must not use any built-in exponent function or operator (for example, do not use pow(x, 0.5) or x ** 0.5).\n\nInput: a single non-negative integer.\nOutput: floor(sqrt(x)).",
    [
        {"input": "x = 4", "output": "2"},
        {"input": "x = 8", "output": "2", "explanation": "sqrt(8) = 2.828..., rounded down is 2."},
    ],
    ["0 <= x <= 2^31 - 1"],
    "mySqrt", "my_sqrt", "x",
    cases_from(
        [("perfect square", (4,)), ("non perfect", (8,)), ("zero", (0,)), ("one", (1,)), ("large", (2147395599,))],
        ref_my_sqrt, lambda a, r: (f"{a[0]}\n", str(r)),
    ),
))

# 5) find-disappeared-numbers : int[] -> int[]
new.append(p_arr_arr(
    "find-disappeared-numbers", "Find All Numbers Disappeared in an Array", "easy", ["array", "hash-map"],
    "Given an array nums of n integers where nums[i] is in the range [1, n], return an array of all the integers in the range [1, n] that do not appear in nums.\n\nInput: a JSON array of integers.\nOutput: a JSON array of the missing integers, in ascending order (for example [5,6]).",
    [
        {"input": "nums = [4,3,2,7,8,2,3,1]", "output": "[5,6]"},
        {"input": "nums = [1,1]", "output": "[2]"},
    ],
    ["n == nums.length", "1 <= n <= 10^5", "1 <= nums[i] <= n"],
    "findDisappearedNumbers", "find_disappeared_numbers", "nums",
    cases_from(
        [("two missing", ([4, 3, 2, 7, 8, 2, 3, 1],)), ("one missing", ([1, 1],)), ("none missing", ([1],)), ("dup two", ([2, 2],)), ("complete", ([1, 2, 3],))],
        ref_disappeared, lambda a, r: (jarr(a[0]) + "\n", json.dumps(r, separators=(",", ":"))),
    ),
))

# 6) intersection-of-two-arrays : (int[],int[]) -> int[]
new.append(p_arrarr_arr(
    "intersection-of-two-arrays", "Intersection of Two Arrays", "easy", ["array", "hash-map"],
    "Given two integer arrays nums1 and nums2, return an array of their intersection. Each element in the result must be unique.\n\nReturn the result sorted in ascending order.\n\nInput: line 1 is nums1 as a JSON array; line 2 is nums2 as a JSON array.\nOutput: a JSON array of the unique common values, sorted ascending.",
    [
        {"input": "nums1 = [1,2,2,1], nums2 = [2,2]", "output": "[2]"},
        {"input": "nums1 = [4,9,5], nums2 = [9,4,9,8,4]", "output": "[4,9]"},
    ],
    ["1 <= nums1.length, nums2.length <= 1000", "0 <= nums1[i], nums2[i] <= 1000"],
    "intersection", "intersection", "nums1", "nums2",
    cases_from(
        [("single common", ([1, 2, 2, 1], [2, 2])), ("two common", ([4, 9, 5], [9, 4, 9, 8, 4])), ("disjoint", ([1, 2], [3, 4])), ("identical", ([1, 2, 3], [1, 2, 3])), ("one element", ([5], [5, 5, 5]))],
        ref_intersection, lambda a, r: (jarr(a[0]) + "\n" + jarr(a[1]) + "\n", json.dumps(r, separators=(",", ":"))),
    ),
))

# 7) power-of-three : int -> bool
new.append(p_int_bool(
    "power-of-three", "Power of Three", "easy", ["math", "recursion"],
    "Given an integer n, return true if it is a power of three. Otherwise, return false.\n\nAn integer n is a power of three if there exists an integer x such that n == 3^x.\n\nInput: a single integer.\nOutput: 'true' or 'false'.",
    [
        {"input": "n = 27", "output": "true", "explanation": "27 = 3^3."},
        {"input": "n = 0", "output": "false"},
        {"input": "n = -1", "output": "false"},
    ],
    ["-2^31 <= n <= 2^31 - 1"],
    "isPowerOfThree", "is_power_of_three", "n",
    cases_from(
        [("three cubed", (27,)), ("zero", (0,)), ("negative", (-3,)), ("nine", (9,)), ("not power", (45,))],
        ref_power_of_three, lambda a, r: (f"{a[0]}\n", "true" if r else "false"),
    ),
))

# 8) ugly-number : int -> bool
new.append(p_int_bool(
    "ugly-number", "Ugly Number", "easy", ["math"],
    "An ugly number is a positive integer whose prime factors are limited to 2, 3, and 5.\n\nGiven an integer n, return true if n is an ugly number.\n\nBy convention, 1 is treated as an ugly number (it has no prime factors).\n\nInput: a single integer.\nOutput: 'true' or 'false'.",
    [
        {"input": "n = 6", "output": "true", "explanation": "6 = 2 * 3."},
        {"input": "n = 1", "output": "true", "explanation": "1 has no prime factors, so it is ugly by convention."},
        {"input": "n = 14", "output": "false", "explanation": "14 = 2 * 7, and 7 is not allowed."},
    ],
    ["-2^31 <= n <= 2^31 - 1"],
    "isUgly", "is_ugly", "n",
    cases_from(
        [("two times three", (6,)), ("one", (1,)), ("has seven", (14,)), ("power of two", (8,)), ("zero", (0,))],
        ref_ugly, lambda a, r: (f"{a[0]}\n", "true" if r else "false"),
    ),
))

# 9) arranging-coins : int -> int
new.append(p_int_int(
    "arranging-coins", "Arranging Coins", "easy", ["math", "binary-search"],
    "You have n coins and you want to build a staircase. The staircase consists of k rows where the i-th row has exactly i coins. The last row of the staircase may be incomplete.\n\nGiven the integer n, return the number of complete rows of the staircase you can build.\n\nInput: a single non-negative integer.\nOutput: the number of complete rows.",
    [
        {"input": "n = 5", "output": "2", "explanation": "Rows of 1 and 2 coins use 3 coins; the third row would need 3 but only 2 remain."},
        {"input": "n = 8", "output": "3"},
    ],
    ["0 <= n <= 2^31 - 1"],
    "arrangeCoins", "arrange_coins", "n",
    cases_from(
        [("five", (5,)), ("eight", (8,)), ("one", (1,)), ("zero", (0,)), ("large", (1804289383,))],
        ref_arrange_coins, lambda a, r: (f"{a[0]}\n", str(r)),
    ),
))

# 10) gcd-of-two-numbers : (int,int) -> int
new.append(p_intint_int(
    "gcd-of-two-numbers", "Greatest Common Divisor", "easy", ["math"],
    "Given two positive integers a and b, return their greatest common divisor: the largest positive integer that divides both a and b without a remainder.\n\nInput: line 1 is a; line 2 is b.\nOutput: gcd(a, b).",
    [
        {"input": "a = 12, b = 8", "output": "4"},
        {"input": "a = 7, b = 5", "output": "1", "explanation": "7 and 5 are coprime."},
    ],
    ["1 <= a, b <= 2^31 - 1"],
    "gcd", "gcd", "a", "b",
    cases_from(
        [("shared factor", (12, 8)), ("coprime", (7, 5)), ("divisible", (100, 10)), ("equal", (9, 9)), ("one input", (1, 999))],
        ref_gcd, lambda a, r: (f"{a[0]}\n{a[1]}\n", str(r)),
    ),
))

# 11) first-unique-character : str -> int
new.append(p_str_int(
    "first-unique-character", "First Unique Character in a String", "easy", ["string", "hash-map"],
    "Given a string s, return the index of the first non-repeating character in it. If it does not exist, return -1.\n\nInput: the string s (lowercase English letters).\nOutput: the index of the first unique character, or -1.",
    [
        {"input": 's = "leetcode"', "output": "0"},
        {"input": 's = "loveleetcode"', "output": "2"},
        {"input": 's = "aabb"', "output": "-1"},
    ],
    ["1 <= s.length <= 10^5", "s consists of only lowercase English letters."],
    "firstUniqChar", "first_uniq_char", "s",
    cases_from(
        [("front unique", ("leetcode",)), ("middle unique", ("loveleetcode",)), ("no unique", ("aabb",)), ("single char", ("z",)), ("later unique", ("abcabd",))],
        ref_first_uniq, lambda a, r: (f"{a[0]}\n", str(r)),
    ),
))

# 12) running-sum : int[] -> int[]
new.append(p_arr_arr(
    "running-sum", "Running Sum of 1d Array", "easy", ["array", "prefix-sum"],
    "Given an array nums, the running sum of an array is defined as runningSum[i] = sum(nums[0..i]).\n\nReturn the running sum of nums.\n\nInput: a JSON array of integers.\nOutput: a JSON array of the running sums.",
    [
        {"input": "nums = [1,2,3,4]", "output": "[1,3,6,10]", "explanation": "Running sum is [1, 1+2, 1+2+3, 1+2+3+4]."},
        {"input": "nums = [1,1,1,1,1]", "output": "[1,2,3,4,5]"},
    ],
    ["1 <= nums.length <= 1000", "-10^6 <= nums[i] <= 10^6"],
    "runningSum", "running_sum", "nums",
    cases_from(
        [("basic", ([1, 2, 3, 4],)), ("single", ([1],)), ("negatives", ([1, -1, 1, -1],)), ("all same", ([3, 3, 3],)), ("ones", ([1, 1, 1, 1, 1],))],
        ref_running_sum, lambda a, r: (jarr(a[0]) + "\n", json.dumps(r, separators=(",", ":"))),
    ),
))

# 12) happy-number : int -> bool
new.append(p_int_bool(
    "happy-number", "Happy Number", "easy", ["math", "hash-set"],
    "A happy number is defined by the following process: starting with any positive integer, replace the number by the sum of the squares of its digits, and repeat until the number equals 1 (where it stays), or it loops endlessly in a cycle that never includes 1.\n\nReturn true if n is a happy number, and false otherwise.\n\nInput: a single positive integer.\nOutput: 'true' or 'false'.",
    [
        {"input": "n = 19", "output": "true", "explanation": "1^2+9^2=82, 8^2+2^2=68, 6^2+8^2=100, 1^2+0^2+0^2=1."},
        {"input": "n = 2", "output": "false"},
    ],
    ["1 <= n <= 2^31 - 1"],
    "isHappy", "is_happy", "n",
    cases_from(
        [("happy 19", (19,)), ("unhappy 2", (2,)), ("one", (1,)), ("happy 7", (7,)), ("unhappy 4", (4,)), ("happy 100", (100,))],
        ref_happy, lambda a, r: (f"{a[0]}\n", "true" if r else "false"),
    ),
))

# 13) perfect-number : int -> bool
new.append(p_int_bool(
    "perfect-number", "Perfect Number", "easy", ["math"],
    "A perfect number is a positive integer that is equal to the sum of its positive divisors, excluding the number itself.\n\nGiven an integer n, return true if n is a perfect number, otherwise return false.\n\nInput: a single positive integer.\nOutput: 'true' or 'false'.",
    [
        {"input": "n = 28", "output": "true", "explanation": "28 = 1 + 2 + 4 + 7 + 14."},
        {"input": "n = 7", "output": "false"},
    ],
    ["1 <= n <= 10^8"],
    "isPerfectNumber", "is_perfect_number", "n",
    cases_from(
        [("six", (6,)), ("twenty-eight", (28,)), ("not perfect", (7,)), ("one", (1,)), ("496", (496,)), ("8128", (8128,))],
        ref_perfect, lambda a, r: (f"{a[0]}\n", "true" if r else "false"),
    ),
))

# 14) power-of-four : int -> bool
new.append(p_int_bool(
    "power-of-four", "Power of Four", "easy", ["math", "bit-manipulation"],
    "Given an integer n, return true if it is a power of four, otherwise return false.\n\nAn integer n is a power of four if there exists an integer x such that n == 4^x.\n\nInput: a single integer.\nOutput: 'true' or 'false'.",
    [
        {"input": "n = 16", "output": "true"},
        {"input": "n = 5", "output": "false"},
        {"input": "n = 1", "output": "true"},
    ],
    ["-2^31 <= n <= 2^31 - 1"],
    "isPowerOfFour", "is_power_of_four", "n",
    cases_from(
        [("sixteen", (16,)), ("five", (5,)), ("one", (1,)), ("zero", (0,)), ("negative", (-4,)), ("64", (64,)), ("power of two not four", (8,))],
        ref_power_of_four, lambda a, r: (f"{a[0]}\n", "true" if r else "false"),
    ),
))

# 15) factorial-trailing-zeroes : int -> int
new.append(p_int_int(
    "factorial-trailing-zeroes", "Factorial Trailing Zeroes", "medium", ["math"],
    "Given an integer n, return the number of trailing zeroes in n! (n factorial).\n\nNote: n! = n * (n - 1) * (n - 2) * ... * 3 * 2 * 1.\n\nInput: a single integer.\nOutput: the count of trailing zeroes.",
    [
        {"input": "n = 3", "output": "0", "explanation": "3! = 6, no trailing zero."},
        {"input": "n = 5", "output": "1", "explanation": "5! = 120, one trailing zero."},
        {"input": "n = 10", "output": "2"},
    ],
    ["0 <= n <= 10^4"],
    "trailingZeroes", "trailing_zeroes", "n",
    cases_from(
        [("three", (3,)), ("five", (5,)), ("ten", (10,)), ("zero", (0,)), ("25", (25,)), ("100", (100,))],
        ref_trailing_zeroes, lambda a, r: (f"{a[0]}\n", str(r)),
    ),
))

# 16) count-odds-in-range : (int, int) -> int
new.append(p_intint_int(
    "count-odds-in-range", "Count Odd Numbers in an Interval Range", "easy", ["math"],
    "Given two non-negative integers low and high, return the count of odd numbers between low and high (inclusive).\n\nInput: line 1 is low; line 2 is high.\nOutput: the count of odd numbers.",
    [
        {"input": "low = 3, high = 7", "output": "3", "explanation": "The odd numbers are 3, 5, 7."},
        {"input": "low = 8, high = 10", "output": "1", "explanation": "The odd number is 9."},
    ],
    ["0 <= low <= high <= 10^9"],
    "countOdds", "count_odds", "low", "high",
    cases_from(
        [("basic", (3, 7)), ("single odd", (8, 10)), ("same even", (4, 4)), ("same odd", (5, 5)), ("from zero", (0, 10)), ("large", (2, 1000000000))],
        ref_count_odds, lambda a, r: (f"{a[0]}\n{a[1]}\n", str(r)),
    ),
))

# 17) sum-of-two-integers : (int, int) -> int
new.append(p_intint_int(
    "sum-of-two-integers", "Sum of Two Integers", "medium", ["math", "bit-manipulation"],
    "Given two integers a and b, return the sum of the two integers without using the operators + and -.\n\nInput: line 1 is a; line 2 is b.\nOutput: the sum a + b.",
    [
        {"input": "a = 1, b = 2", "output": "3"},
        {"input": "a = 2, b = 3", "output": "5"},
        {"input": "a = -2, b = 3", "output": "1"},
    ],
    ["-1000 <= a, b <= 1000"],
    "getSum", "get_sum", "a", "b",
    cases_from(
        [("small", (1, 2)), ("both positive", (2, 3)), ("mixed sign", (-2, 3)), ("both negative", (-5, -7)), ("with zero", (0, 42)), ("cancel", (10, -10))],
        ref_get_sum, lambda a, r: (f"{a[0]}\n{a[1]}\n", str(r)),
    ),
))

# 18) array-partition : int[] -> int
new.append(p_arr_int(
    "array-partition", "Array Partition", "easy", ["array", "sorting", "greedy"],
    "Given an integer array nums of 2n integers, group these integers into n pairs (a1, b1), (a2, b2), ..., (an, bn) such that the sum of min(ai, bi) for all i is maximized. Return the maximized sum.\n\nInput: an array of 2n integers.\nOutput: the maximized sum.",
    [
        {"input": "nums = [1,4,3,2]", "output": "4", "explanation": "Pair up as (1,2) and (3,4): min(1,2)+min(3,4) = 1+3 = 4."},
        {"input": "nums = [6,2,6,5,1,2]", "output": "9", "explanation": "(1,2),(2,5),(6,6): 1+2+6 = 9."},
    ],
    ["1 <= n <= 10^4", "nums.length == 2 * n", "-10^4 <= nums[i] <= 10^4"],
    "arrayPairSum", "array_pair_sum", "nums",
    cases_from(
        [("basic", ([1, 4, 3, 2],)), ("larger", ([6, 2, 6, 5, 1, 2],)), ("single pair", ([1, 2],)), ("negatives", ([-1, -2, -3, -4],)), ("equal", ([5, 5, 5, 5],))],
        ref_array_partition, lambda a, r: (jarr(a[0]) + "\n", str(r)),
    ),
))

# 19) max-product-two-elements : int[] -> int
new.append(p_arr_int(
    "max-product-two-elements", "Maximum Product of Two Elements", "easy", ["array"],
    "Given the array of integers nums, you will choose two different indices i and j of that array. Return the maximum value of (nums[i] - 1) * (nums[j] - 1).\n\nInput: an array of integers.\nOutput: the maximum product.",
    [
        {"input": "nums = [3,4,5,2]", "output": "12", "explanation": "Choosing 5 and 4: (5-1)*(4-1) = 4*3 = 12."},
        {"input": "nums = [1,5,4,5]", "output": "16", "explanation": "Choosing the two 5s: (5-1)*(5-1) = 16."},
    ],
    ["2 <= nums.length <= 500", "1 <= nums[i] <= 10^3"],
    "maxProduct", "max_product", "nums",
    cases_from(
        [("basic", ([3, 4, 5, 2],)), ("duplicate max", ([1, 5, 4, 5],)), ("two elements", ([3, 7],)), ("descending", ([10, 9, 8, 7],)), ("all ones", ([1, 1, 1],))],
        ref_max_product_two, lambda a, r: (jarr(a[0]) + "\n", str(r)),
    ),
))

# 20) candy : int[] -> int
new.append(p_arr_int(
    "candy", "Candy", "hard", ["array", "greedy"],
    "There are n children standing in a line. Each child is assigned a rating value given in the integer array ratings.\n\nYou are giving candies to these children subject to the following requirements:\n- Each child must have at least one candy.\n- Children with a higher rating get more candies than their neighbors.\n\nReturn the minimum number of candies you need to have to distribute the candies to the children.\n\nInput: an array of integer ratings.\nOutput: the minimum total number of candies.",
    [
        {"input": "ratings = [1,0,2]", "output": "5", "explanation": "You can allocate 2, 1, 2 candies respectively."},
        {"input": "ratings = [1,2,2]", "output": "4", "explanation": "Allocate 1, 2, 1 candies; the third child gets 1 candy, which satisfies the requirements."},
    ],
    ["n == ratings.length", "1 <= n <= 2 * 10^4", "0 <= ratings[i] <= 2 * 10^4"],
    "candy", "candy", "ratings",
    cases_from(
        [("valley", ([1, 0, 2],)), ("equal neighbors", ([1, 2, 2],)), ("peak", ([1, 3, 2, 2, 1],)), ("ascending", ([1, 2, 3, 4, 5],)), ("descending", ([5, 4, 3, 2, 1],)), ("single", ([1],)), ("all equal", ([2, 2, 2],))],
        ref_candy, lambda a, r: (jarr(a[0]) + "\n", str(r)),
    ),
))

# 21) best-time-to-buy-and-sell-stock-iii : int[] -> int
new.append(p_arr_int(
    "best-time-to-buy-and-sell-stock-iii", "Best Time to Buy and Sell Stock III", "hard", ["array", "dynamic-programming"],
    "You are given an array prices where prices[i] is the price of a given stock on the i-th day.\n\nFind the maximum profit you can achieve. You may complete at most two transactions.\n\nNote: You may not engage in multiple transactions simultaneously (you must sell the stock before you buy again).\n\nInput: an array of stock prices.\nOutput: the maximum achievable profit.",
    [
        {"input": "prices = [3,3,5,0,0,3,1,4]", "output": "6", "explanation": "Buy on day 4 (price 0) and sell on day 6 (price 3), profit 3; then buy on day 7 (price 1) and sell on day 8 (price 4), profit 3. Total = 6."},
        {"input": "prices = [1,2,3,4,5]", "output": "4", "explanation": "Buy on day 1 and sell on day 5; a single transaction of profit 4 is optimal."},
        {"input": "prices = [7,6,4,3,1]", "output": "0", "explanation": "Prices only fall, so no transaction is made and profit is 0."},
    ],
    ["1 <= prices.length <= 10^5", "0 <= prices[i] <= 10^5"],
    "maxProfit", "max_profit", "prices",
    cases_from(
        [("two transactions", ([3, 3, 5, 0, 0, 3, 1, 4],)), ("single best", ([1, 2, 3, 4, 5],)), ("no profit", ([7, 6, 4, 3, 1],)), ("single day", ([1],)), ("two peaks", ([1, 2, 4, 2, 5, 7, 2, 4, 9, 0],)), ("flat", ([2, 2, 2, 2],))],
        ref_max_profit_iii, lambda a, r: (jarr(a[0]) + "\n", str(r)),
    ),
))

# 22) maximum-gap : int[] -> int
new.append(p_arr_int(
    "maximum-gap", "Maximum Gap", "hard", ["array", "sorting", "bucket-sort"],
    "Given an integer array nums, return the maximum difference between two successive elements in its sorted form. If the array contains less than two elements, return 0.\n\nYou must write an algorithm that runs in linear time and uses linear extra space.\n\nInput: a JSON array of integers.\nOutput: the maximum gap between successive elements once sorted.",
    [
        {"input": "nums = [3,6,9,1]", "output": "3", "explanation": "The sorted form is [1,3,6,9]; either (3,6) or (6,9) has the maximum gap of 3."},
        {"input": "nums = [10]", "output": "0", "explanation": "The array contains less than two elements, so return 0."},
    ],
    ["1 <= nums.length <= 10^5", "0 <= nums[i] <= 10^9"],
    "maximumGap", "maximum_gap", "nums",
    cases_from(
        [("basic", ([3, 6, 9, 1],)), ("single", ([10],)), ("all equal", ([1, 1, 1],)), ("far apart", ([1, 10000000],)), ("consecutive", ([5, 3, 1, 4, 2],)), ("two elements", ([1, 100],)), ("with zero", ([0, 3, 8, 2],))],
        ref_maximum_gap, lambda a, r: (jarr(a[0]) + "\n", str(r)),
    ),
))

# 23) count-of-smaller-numbers-after-self : int[] -> int[]
new.append(p_arr_arr(
    "count-of-smaller-numbers-after-self", "Count of Smaller Numbers After Self", "hard", ["array", "binary-indexed-tree", "merge-sort"],
    "Given an integer array nums, return an integer array counts where counts[i] is the number of smaller elements to the right of nums[i].\n\nInput: a JSON array of integers.\nOutput: a JSON array counts of the same length.",
    [
        {"input": "nums = [5,2,6,1]", "output": "[2,1,1,0]", "explanation": "To the right of 5 there are two smaller (2 and 1); right of 2 there is one (1); right of 6 there is one (1); right of 1 there are none."},
        {"input": "nums = [-1]", "output": "[0]"},
        {"input": "nums = [-1,-1]", "output": "[0,0]"},
    ],
    ["1 <= nums.length <= 10^5", "-10^4 <= nums[i] <= 10^4"],
    "countSmaller", "count_smaller", "nums",
    cases_from(
        [("basic", ([5, 2, 6, 1],)), ("single", ([-1],)), ("two equal", ([-1, -1],)), ("ascending", ([1, 2, 3, 4],)), ("descending", ([4, 3, 2, 1],)), ("mixed", ([2, 0, 1],)), ("duplicates", ([3, 3, 3],))],
        ref_count_smaller, lambda a, r: (jarr(a[0]) + "\n", json.dumps(r, separators=(",", ":"))),
    ),
))

# 24) longest-valid-parentheses : string -> int
new.append(p_str_int(
    "longest-valid-parentheses", "Longest Valid Parentheses", "hard", ["string", "stack", "dynamic-programming"],
    "Given a string containing just the characters '(' and ')', return the length of the longest valid (well-formed) parentheses substring.\n\nA substring is valid if every opening bracket has a matching closing bracket that appears after it, and the brackets are correctly nested.\n\nInput: a single line containing the string (it may be empty).\nOutput: the length of the longest valid parentheses substring.",
    [
        {"input": "s = \"(()\"", "output": "2", "explanation": "The longest valid substring is \"()\", of length 2."},
        {"input": "s = \")()())\"", "output": "4", "explanation": "The longest valid substring is \"()()\", of length 4."},
        {"input": "s = \"\"", "output": "0", "explanation": "There is no valid substring in an empty string."},
    ],
    ["0 <= s.length <= 3 * 10^4", "s[i] is '(' or ')'"],
    "longestValidParentheses", "longest_valid_parentheses", "s",
    cases_from(
        [
            ("unclosed open", ("(()",)),
            ("leading close", (")()())",)),
            ("empty", ("",)),
            ("all open", ("((((",)),
            ("fully nested", ("(((())))",)),
            ("split runs", ("()(()",)),
            ("long tail", ("()(())",)),
        ],
        ref_longest_valid_parentheses, lambda a, r: (a[0] + "\n", str(r)),
    ),
))

# 25) split-array-largest-sum : (int[], int) -> int
new.append(p_arrint_int(
    "split-array-largest-sum", "Split Array Largest Sum", "hard", ["array", "binary-search", "dynamic-programming"],
    "Given an integer array nums and an integer k, split nums into k non-empty contiguous subarrays.\n\nWrite an algorithm to minimise the largest sum among these k subarrays, and return that minimised largest sum.\n\nInput: line 1 is an array of integers, line 2 is the integer k.\nOutput: the smallest possible value of the largest subarray sum.",
    [
        {"input": "nums = [7,2,5,10,8], k = 2", "output": "18", "explanation": "The best split is [7,2,5] and [10,8]; the largest sum is 18, and no split does better."},
        {"input": "nums = [1,2,3,4,5], k = 2", "output": "9", "explanation": "Split into [1,2,3] and [4,5]; the largest sum is 9."},
        {"input": "nums = [1,4,4], k = 3", "output": "4", "explanation": "Every element becomes its own subarray, so the largest sum is 4."},
    ],
    ["1 <= nums.length <= 1000", "0 <= nums[i] <= 10^6", "1 <= k <= min(50, nums.length)"],
    "splitArray", "split_array", "nums", "k",
    cases_from(
        [
            ("classic", ([7, 2, 5, 10, 8], 2)),
            ("even split", ([1, 2, 3, 4, 5], 2)),
            ("one each", ([1, 4, 4], 3)),
            ("single part", ([1, 2, 3, 4, 5], 1)),
            ("single element", ([10], 1)),
            ("with zeros", ([0, 0, 5, 0, 3], 2)),
            ("dominant max", ([2, 3, 1, 100, 4, 5], 3)),
        ],
        ref_split_array, lambda a, r: (jarr(a[0]) + "\n" + str(a[1]) + "\n", str(r)),
    ),
))

# 26) number-of-digit-one : int -> int
new.append(p_int_int(
    "number-of-digit-one", "Number of Digit One", "hard", ["math", "dynamic-programming", "recursion"],
    "Given an integer n, count the total number of times the digit 1 appears in all non-negative integers less than or equal to n.\n\nA single number can contribute more than once: 11 contains the digit 1 twice, so it counts twice.\n\nInput: a single integer n.\nOutput: the total number of times the digit 1 appears.",
    [
        {"input": "n = 13", "output": "6", "explanation": "The digit 1 appears in 1, 10, 11 (twice), 12 and 13, giving 6 occurrences."},
        {"input": "n = 0", "output": "0", "explanation": "Only the number 0 is in range, and it contains no digit 1."},
        {"input": "n = 100", "output": "21", "explanation": "1 appears once in each of 1 and 21..91, twice in 11, and in every number from 10 to 19 and in 100."},
    ],
    ["0 <= n <= 10^9"],
    "countDigitOne", "count_digit_one", "n",
    cases_from(
        [
            ("classic", (13,)),
            ("zero", (0,)),
            ("single one", (1,)),
            ("no tens", (9,)),
            ("first ten", (10,)),
            ("round hundred", (100,)),
            ("large", (1000000000,)),
        ],
        ref_count_digit_one, lambda a, r: (f"{a[0]}\n", str(r)),
    ),
))

# 27) super-egg-drop : (int, int) -> int
new.append(p_intint_int(
    "super-egg-drop", "Super Egg Drop", "hard", ["math", "binary-search", "dynamic-programming"],
    "You are given k identical eggs and a building with n floors numbered from 1 to n.\n\nThere is a floor f, with 0 <= f <= n, such that an egg dropped from any floor above f breaks, and an egg dropped from floor f or below does not. Each move you take one unbroken egg and drop it from a floor of your choice; an egg that breaks cannot be reused, and one that survives can be dropped again.\n\nReturn the minimum number of moves that is always enough to determine f, no matter where f actually is.\n\nInput: line 1 is k, the number of eggs; line 2 is n, the number of floors.\nOutput: the minimum number of moves needed in the worst case.",
    [
        {"input": "k = 1, n = 2", "output": "2", "explanation": "With one egg you must search upward one floor at a time: drop from floor 1, and if it survives drop from floor 2."},
        {"input": "k = 2, n = 6", "output": "3", "explanation": "Three moves are always enough with two eggs, and two moves are not."},
        {"input": "k = 3, n = 14", "output": "4", "explanation": "Four moves suffice for 14 floors once a third egg is available."},
    ],
    ["1 <= k <= 100", "1 <= n <= 10^4"],
    "superEggDrop", "super_egg_drop", "k", "n",
    cases_from(
        [
            ("one egg", (1, 2)),
            ("two eggs", (2, 6)),
            ("three eggs", (3, 14)),
            ("single floor", (1, 1)),
            ("two eggs tall building", (2, 100)),
            ("many eggs", (10, 10000)),
            ("eggs exceed need", (100, 10000)),
        ],
        ref_super_egg_drop, lambda a, r: (f"{a[0]}\n{a[1]}\n", str(r)),
    ),
))

# 28) minimum-path-sum : int[][] -> int
new.append(p_grid_int(
    "minimum-path-sum", "Minimum Path Sum", "medium", ["matrix", "array", "dynamic-programming", "grid"],
    "Given an m x n grid filled with non-negative numbers, find a path from the top-left cell to the bottom-right cell that minimises the sum of the numbers along the path.\n\nYou may only ever move one cell to the right or one cell down.\n\nInput: a single line holding the grid as a list of rows, e.g. [[1,3,1],[1,5,1]].\nOutput: the smallest achievable path sum.",
    [
        {"input": "grid = [[1,3,1],[1,5,1],[4,2,1]]", "output": "7", "explanation": "The path 1 -> 3 -> 1 -> 1 -> 1 sums to 7, which is the smallest possible."},
        {"input": "grid = [[1,2,3],[4,5,6]]", "output": "12", "explanation": "The path 1 -> 2 -> 3 -> 6 sums to 12."},
        {"input": "grid = [[5]]", "output": "5", "explanation": "A single cell is both the start and the end, so the answer is that cell."},
    ],
    ["1 <= m, n <= 200", "0 <= grid[i][j] <= 200"],
    "minPathSum", "min_path_sum", "grid",
    cases_from(
        [
            ("classic", ([[1, 3, 1], [1, 5, 1], [4, 2, 1]],)),
            ("two rows", ([[1, 2, 3], [4, 5, 6]],)),
            ("single cell", ([[5]],)),
            ("single row", ([[1, 2, 3, 4]],)),
            ("single column", ([[1], [2], [3]],)),
            ("all zeroes", ([[0, 0], [0, 0]],)),
            ("cheap detour", ([[1, 9, 9, 9], [1, 1, 1, 9], [9, 9, 1, 1]],)),
        ],
        ref_min_path_sum, lambda a, r: (jg(a[0]) + "\n", str(r)),
    ),
))

# 29) number-of-provinces : int[][] -> int
new.append(p_grid_int(
    "number-of-provinces", "Number of Provinces", "medium", ["graph", "depth-first-search", "breadth-first-search", "union-find", "matrix"],
    "There are n cities. Some of them are connected directly, and if city a is connected to city b and city b is connected to city c, then a and c are connected indirectly. A province is a group of cities that are all connected to each other, directly or indirectly, and which has no connection to any city outside the group.\n\nYou are given an n x n matrix isConnected where isConnected[i][j] is 1 if the i-th and j-th cities are directly connected and 0 otherwise. Return the number of provinces.\n\nInput: a single line holding the matrix as a list of rows, e.g. [[1,1,0],[1,1,0],[0,0,1]].\nOutput: the number of provinces.",
    [
        {"input": "isConnected = [[1,1,0],[1,1,0],[0,0,1]]", "output": "2", "explanation": "Cities 0 and 1 form one province and city 2 forms another."},
        {"input": "isConnected = [[1,0,0],[0,1,0],[0,0,1]]", "output": "3", "explanation": "No city is connected to any other, so each is its own province."},
        {"input": "isConnected = [[1,1,0,0],[1,1,1,0],[0,1,1,0],[0,0,0,1]]", "output": "2", "explanation": "Cities 0, 1 and 2 are linked in a chain, so they form a single province alongside the lone city 3."},
    ],
    ["1 <= n <= 200", "isConnected[i][j] is 1 or 0", "isConnected[i][i] == 1", "isConnected[i][j] == isConnected[j][i]"],
    "findCircleNum", "find_circle_num", "isConnected",
    cases_from(
        [
            ("two provinces", ([[1, 1, 0], [1, 1, 0], [0, 0, 1]],)),
            ("all separate", ([[1, 0, 0], [0, 1, 0], [0, 0, 1]],)),
            ("all connected", ([[1, 1, 1], [1, 1, 1], [1, 1, 1]],)),
            ("single city", ([[1]],)),
            ("chain plus loner", ([[1, 1, 0, 0], [1, 1, 1, 0], [0, 1, 1, 0], [0, 0, 0, 1]],)),
            ("two pairs", ([[1, 1, 0, 0], [1, 1, 0, 0], [0, 0, 1, 1], [0, 0, 1, 1]],)),
            ("indirect link", ([[1, 0, 1, 0, 0], [0, 1, 0, 1, 0], [1, 0, 1, 0, 0], [0, 1, 0, 1, 0], [0, 0, 0, 0, 1]],)),
        ],
        ref_find_circle_num, lambda a, r: (jg(a[0]) + "\n", str(r)),
    ),
))

# 30) unique-paths-iii : int[][] -> int
new.append(p_grid_int(
    "unique-paths-iii", "Unique Paths III", "hard", ["matrix", "backtracking", "depth-first-search", "grid"],
    "You are given an m x n grid where each cell is one of the following:\n\n1 is the starting square (there is exactly one), 2 is the ending square (there is exactly one), 0 is an empty square you may walk over, and -1 is an obstacle you may not enter.\n\nReturn the number of distinct four-directional walks from the starting square to the ending square that step on every non-obstacle square exactly once.\n\nInput: a single line holding the grid as a list of rows, e.g. [[1,0,0,0],[0,0,2,-1]].\nOutput: the number of such walks.",
    [
        {"input": "grid = [[1,0,0,0],[0,0,0,0],[0,0,2,-1]]", "output": "2", "explanation": "Two walks cover all ten walkable squares before finishing on the 2."},
        {"input": "grid = [[1,0,0,0],[0,0,0,0],[0,0,0,2]]", "output": "4", "explanation": "With no obstacle there are four full-coverage walks."},
        {"input": "grid = [[0,1],[2,0]]", "output": "0", "explanation": "Any walk from the 1 to the 2 has to skip a square, so no valid walk exists."},
    ],
    ["1 <= m, n <= 20", "1 <= m * n <= 20", "grid[i][j] is 0, 1, 2, or -1", "there is exactly one 1 and exactly one 2"],
    "uniquePathsIII", "unique_paths_iii", "grid",
    cases_from(
        [
            ("one obstacle", ([[1, 0, 0, 0], [0, 0, 0, 0], [0, 0, 2, -1]],)),
            ("no obstacle", ([[1, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 2]],)),
            ("unreachable coverage", ([[0, 1], [2, 0]],)),
            ("adjacent ends", ([[1, 2]],)),
            ("corridor", ([[1, 0, 0, 2]],)),
            ("blocked corridor", ([[1, -1, 2]],)),
            ("open square", ([[1, 0, 0], [0, 0, 0], [0, 0, 2]],)),
        ],
        ref_unique_paths_iii, lambda a, r: (jg(a[0]) + "\n", str(r)),
    ),
))

# 31) course-schedule : (int, int[][]) -> bool
new.append(p_intgrid_bool(
    "course-schedule", "Course Schedule", "medium", ["graph", "topological-sort", "depth-first-search", "breadth-first-search"],
    "There are numCourses courses labelled from 0 to numCourses - 1. You are given a list of prerequisite pairs, where the pair [a, b] means you must take course b before course a.\n\nReturn true if it is possible to finish every course, and false otherwise. It is impossible exactly when the prerequisites contain a cycle.\n\nInput: line 1 is the integer numCourses, line 2 is the list of prerequisite pairs, e.g. [[1,0]]. An empty list is written as [].\nOutput: 'true' or 'false'.",
    [
        {"input": "numCourses = 2, prerequisites = [[1,0]]", "output": "true", "explanation": "Take course 0 first, then course 1."},
        {"input": "numCourses = 2, prerequisites = [[1,0],[0,1]]", "output": "false", "explanation": "Each course requires the other, so neither can be taken first."},
        {"input": "numCourses = 3, prerequisites = []", "output": "true", "explanation": "With no prerequisites the courses can be taken in any order."},
    ],
    ["1 <= numCourses <= 2000", "0 <= prerequisites.length <= 5000", "prerequisites[i].length == 2", "0 <= a, b < numCourses", "a != b", "all prerequisite pairs are distinct"],
    "canFinish", "can_finish", "numCourses", "prerequisites",
    cases_from(
        [
            ("simple order", (2, [[1, 0]])),
            ("two-course cycle", (2, [[1, 0], [0, 1]])),
            ("no prerequisites", (3, [])),
            ("long chain", (4, [[1, 0], [2, 1], [3, 2]])),
            ("cycle behind a chain", (5, [[1, 0], [2, 1], [3, 2], [1, 3]])),
            ("diamond", (4, [[1, 0], [2, 0], [3, 1], [3, 2]])),
            ("single course", (1, [])),
        ],
        ref_can_finish, lambda a, r: (f"{a[0]}\n" + jg(a[1]) + "\n", "true" if r else "false"),
    ),
))

# 32) minimum-size-subarray-sum : (int[], int) -> int
new.append(p_arrint_int(
    "minimum-size-subarray-sum", "Minimum Size Subarray Sum", "medium", ["array", "sliding-window", "two-pointers", "prefix-sum", "binary-search"],
    "Given an array of positive integers nums and a positive integer target, return the minimal length of a contiguous subarray whose sum is greater than or equal to target.\n\nIf there is no such subarray, return 0 instead.\n\nInput: line 1 is the array, e.g. [2,3,1,2,4,3]; line 2 is target.\nOutput: the minimal length, or 0.",
    [
        {"input": "nums = [2,3,1,2,4,3], target = 7", "output": "2", "explanation": "The subarray [4,3] has sum 7 and is the shortest that reaches the target."},
        {"input": "nums = [1,4,4], target = 4", "output": "1", "explanation": "A single 4 already reaches the target."},
        {"input": "nums = [1,1,1,1,1,1,1,1], target = 11", "output": "0", "explanation": "The whole array sums to 8, so no subarray reaches 11."},
    ],
    ["1 <= target <= 10^9", "1 <= nums.length <= 10^5", "1 <= nums[i] <= 10^4"],
    "minSubArrayLen", "min_sub_array_len", "nums", "target",
    cases_from(
        [
            ("classic", ([2, 3, 1, 2, 4, 3], 7)),
            ("single element suffices", ([1, 4, 4], 4)),
            ("target unreachable", ([1, 1, 1, 1, 1, 1, 1, 1], 11)),
            ("whole array exactly", ([1, 2, 3], 6)),
            ("single element array", ([5], 5)),
            ("tiny target", ([10, 2, 3], 1)),
            ("front heavy", ([12, 28, 83, 4, 25, 26, 25, 2, 25, 25, 25, 12], 213)),
        ],
        ref_min_sub_array_len, lambda a, r: (jarr(a[0]) + f"\n{a[1]}\n", str(r)),
    ),
))

# 33) longest-common-subsequence : (str, str) -> int
new.append(p_strstr_int(
    "longest-common-subsequence", "Longest Common Subsequence", "medium", ["string", "dynamic-programming"],
    "Given two strings text1 and text2, return the length of their longest common subsequence. If there is no common subsequence, return 0.\n\nA subsequence of a string is a new string formed from the original by deleting some (possibly no) characters without changing the relative order of the remaining characters. A common subsequence is a subsequence of both strings.\n\nInput: line 1 is text1; line 2 is text2.\nOutput: the length of the longest common subsequence.",
    [
        {"input": 'text1 = "abcde", text2 = "ace"', "output": "3", "explanation": 'The longest common subsequence is "ace".'},
        {"input": 'text1 = "abc", text2 = "abc"', "output": "3", "explanation": "The whole string is common to both."},
        {"input": 'text1 = "abc", text2 = "def"', "output": "0", "explanation": "There is no common character."},
    ],
    ["1 <= text1.length, text2.length <= 1000", "text1 and text2 consist of lowercase English characters."],
    "longestCommonSubsequence", "longest_common_subsequence", "text1", "text2",
    cases_from(
        [
            ("abcde and ace", ("abcde", "ace")),
            ("identical", ("abc", "abc")),
            ("nothing in common", ("abc", "def")),
            ("single matching char", ("a", "a")),
            ("one char overlap", ("bl", "yby")),
            ("interleaved", ("bsbininm", "jmjkbkjkv")),
            ("longer pair", ("oxcpqrsvwf", "shmtulqrypy")),
        ],
        ref_longest_common_subsequence, lambda a, r: (f"{a[0]}\n{a[1]}\n", str(r)),
    ),
))

# 34) longest-repeating-character-replacement : (str, int) -> int
new.append(p_strint_int(
    "longest-repeating-character-replacement", "Longest Repeating Character Replacement", "medium", ["string", "sliding-window", "hash-map"],
    "You are given a string s and an integer k. You may choose any character of the string and change it to any other uppercase English character, and you may do this at most k times.\n\nReturn the length of the longest substring containing the same letter you can obtain after performing those changes.\n\nInput: line 1 is s; line 2 is k.\nOutput: the length of the longest achievable run.",
    [
        {"input": 's = "ABAB", k = 2', "output": "4", "explanation": "Change both A's into B's, or both B's into A's."},
        {"input": 's = "AABABBA", k = 1', "output": "4", "explanation": 'Change the middle A into a B to get "AABBBBA", which contains "BBBB".'},
        {"input": 's = "ABCDE", k = 0', "output": "1", "explanation": "With no changes allowed the best run is a single character."},
    ],
    ["1 <= s.length <= 10^5", "s consists of only uppercase English letters.", "0 <= k <= s.length"],
    "characterReplacement", "character_replacement", "s", "k",
    cases_from(
        [
            ("two swaps", ("ABAB", 2)),
            ("one swap in the middle", ("AABABBA", 1)),
            ("no swaps allowed", ("ABCDE", 0)),
            ("already uniform", ("AAAA", 2)),
            ("single character", ("A", 0)),
            ("k exceeds length", ("ABC", 5)),
            ("long run with tail", ("AABBBCCCCA", 2)),
        ],
        ref_character_replacement, lambda a, r: (f"{a[0]}\n{a[1]}\n", str(r)),
    ),
))

# 35) rotting-oranges : int[][] -> int
new.append(p_grid_int(
    "rotting-oranges", "Rotting Oranges", "medium", ["breadth-first-search", "matrix", "grid", "simulation"],
    "You are given a grid where each cell is 0 (empty), 1 (a fresh orange) or 2 (a rotten orange).\n\nEvery minute, any fresh orange that is horizontally or vertically adjacent to a rotten orange becomes rotten. Return the minimum number of minutes until no cell has a fresh orange. If that is impossible, return -1.\n\nInput: a single line holding the grid as a list of rows, e.g. [[2,1,1],[1,1,0],[0,1,1]].\nOutput: the number of minutes, or -1.",
    [
        {"input": "grid = [[2,1,1],[1,1,0],[0,1,1]]", "output": "4", "explanation": "The rot spreads outward from the top-left corner and reaches the last orange after 4 minutes."},
        {"input": "grid = [[2,1,1],[0,1,1],[1,0,1]]", "output": "-1", "explanation": "The orange in the bottom-left corner is never reached."},
        {"input": "grid = [[0,2]]", "output": "0", "explanation": "There are no fresh oranges, so zero minutes are needed."},
    ],
    ["1 <= grid.length, grid[i].length <= 10", "grid[i][j] is 0, 1 or 2"],
    "orangesRotting", "oranges_rotting", "grid",
    cases_from(
        [
            ("spreads fully", ([[2, 1, 1], [1, 1, 0], [0, 1, 1]],)),
            ("unreachable corner", ([[2, 1, 1], [0, 1, 1], [1, 0, 1]],)),
            ("no fresh oranges", ([[0, 2]],)),
            ("all empty", ([[0, 0], [0, 0]],)),
            ("already all rotten", ([[2, 2], [2, 2]],)),
            ("lone fresh orange", ([[1]],)),
            ("one minute", ([[2, 1]],)),
        ],
        ref_oranges_rotting, lambda a, r: (jg(a[0]) + "\n", str(r)),
    ),
))

# 36) max-area-of-island : int[][] -> int
new.append(p_grid_int(
    "max-area-of-island", "Max Area of Island", "medium", ["depth-first-search", "breadth-first-search", "union-find", "matrix", "grid"],
    "You are given a binary grid where 1 marks land and 0 marks water. An island is a group of 1s connected horizontally or vertically, and the grid is surrounded by water on all four edges.\n\nThe area of an island is the number of cells with value 1 in that island. Return the maximum area of an island in the grid, or 0 if there is no island.\n\nInput: a single line holding the grid as a list of rows, e.g. [[1,1,0],[0,1,0]].\nOutput: the maximum island area.",
    [
        {"input": "grid = [[1,1,0],[0,1,0],[0,1,1]]", "output": "5", "explanation": "All five land cells are connected into one island."},
        {"input": "grid = [[1,0],[0,1]]", "output": "1", "explanation": "Diagonal cells are not connected, so each island has area 1."},
        {"input": "grid = [[0,0,0],[0,0,0]]", "output": "0", "explanation": "There is no land at all."},
    ],
    ["1 <= grid.length, grid[i].length <= 50", "grid[i][j] is 0 or 1"],
    "maxAreaOfIsland", "max_area_of_island", "grid",
    cases_from(
        [
            ("snake shaped island", ([[1, 1, 0], [0, 1, 0], [0, 1, 1]],)),
            ("diagonals not connected", ([[1, 0], [0, 1]],)),
            ("no land", ([[0, 0, 0], [0, 0, 0]],)),
            ("all land", ([[1, 1], [1, 1]],)),
            ("single cell", ([[1]],)),
            ("two equal islands", ([[1, 1, 0, 1, 1]],)),
            ("largest of several", ([[0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 0, 0, 0], [0, 1, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0], [0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0], [0, 1, 0, 0, 1, 1, 0, 0, 1, 1, 1, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0], [0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0]],)),
        ],
        ref_max_area_of_island, lambda a, r: (jg(a[0]) + "\n", str(r)),
    ),
))

# 37) longest-increasing-subsequence : int[] -> int
new.append(p_arr_int(
    "longest-increasing-subsequence", "Longest Increasing Subsequence", "medium", ["array", "dynamic-programming", "binary-search"],
    "Given an integer array nums, return the length of the longest strictly increasing subsequence.\n\nA subsequence is formed by deleting some (possibly no) elements without changing the order of the remaining elements.\n\nInput: an array of integers.\nOutput: the length of the longest strictly increasing subsequence.",
    [
        {"input": "nums = [10,9,2,5,3,7,101,18]", "output": "4", "explanation": "One longest increasing subsequence is [2,3,7,101]."},
        {"input": "nums = [0,1,0,3,2,3]", "output": "4", "explanation": "One longest increasing subsequence is [0,1,2,3]."},
        {"input": "nums = [7,7,7,7,7]", "output": "1", "explanation": "Equal values are not strictly increasing, so only one element can be used."},
    ],
    ["1 <= nums.length <= 2500", "-10^4 <= nums[i] <= 10^4"],
    "lengthOfLIS", "length_of_lis", "nums",
    cases_from(
        [
            ("classic", ([10, 9, 2, 5, 3, 7, 101, 18],)),
            ("with duplicates", ([0, 1, 0, 3, 2, 3],)),
            ("all equal", ([7, 7, 7, 7, 7],)),
            ("single element", ([5],)),
            ("strictly decreasing", ([9, 7, 5, 3, 1],)),
            ("already increasing", ([1, 2, 3, 4, 5, 6],)),
            ("negatives", ([-3, -5, -1, -8, 0, -2],)),
        ],
        ref_length_of_lis, lambda a, r: (jarr(a[0]) + "\n", str(r)),
    ),
))

# 38) last-stone-weight : int[] -> int
new.append(p_arr_int(
    "last-stone-weight", "Last Stone Weight", "easy", ["array", "heap", "greedy", "sorting"],
    "You are given an array of integers stones where stones[i] is the weight of the i-th stone.\n\nEach turn, take the two heaviest stones x and y with x <= y and smash them together: if x == y both are destroyed, otherwise the stone of weight y - x is put back. Repeat until at most one stone is left.\n\nReturn the weight of the last remaining stone, or 0 if none remains.\n\nInput: an array of positive integers.\nOutput: the weight of the last stone, or 0.",
    [
        {"input": "stones = [2,7,4,1,8,1]", "output": "1", "explanation": "Smash 8 and 7 to get 1, then 4 and 2 to get 2, then 2 and 1 to get 1, then 1 and 1 destroy each other, leaving 1."},
        {"input": "stones = [3,3]", "output": "0", "explanation": "The two equal stones destroy each other."},
        {"input": "stones = [1]", "output": "1", "explanation": "A single stone is never smashed."},
    ],
    ["1 <= stones.length <= 30", "1 <= stones[i] <= 1000"],
    "lastStoneWeight", "last_stone_weight", "stones",
    cases_from(
        [
            ("classic", ([2, 7, 4, 1, 8, 1],)),
            ("single stone", ([1],)),
            ("two equal stones", ([3, 3],)),
            ("all destroyed", ([2, 2, 4, 4],)),
            ("two stones", ([10, 4],)),
            ("three equal", ([1, 1, 1],)),
            ("unsorted", ([9, 3, 2, 10],)),
        ],
        ref_last_stone_weight, lambda a, r: (jarr(a[0]) + "\n", str(r)),
    ),
))

# 39) distinct-subsequences : (str, str) -> int
new.append(p_strstr_int(
    "distinct-subsequences", "Distinct Subsequences", "hard", ["string", "dynamic-programming"],
    "Given two strings s and t, return the number of distinct subsequences of s which equal t.\n\nA subsequence is formed by deleting some (possibly no) characters of s without changing the order of the remaining characters. Two subsequences are distinct when they use different sets of positions, even if they read the same.\n\nInput: line 1 is s; line 2 is t.\nOutput: the number of distinct subsequences.",
    [
        {"input": 's = "rabbbit", t = "rabbit"', "output": "3", "explanation": "There are three ways to choose which of the three b's to drop."},
        {"input": 's = "babgbag", t = "bag"', "output": "5", "explanation": 'Five different position sets in "babgbag" spell "bag".'},
        {"input": 's = "abc", t = "d"', "output": "0", "explanation": "No subsequence of s equals t."},
    ],
    ["1 <= s.length, t.length <= 1000", "s and t consist of English letters.", "The answer fits in a 32-bit signed integer."],
    "numDistinct", "num_distinct", "s", "t",
    cases_from(
        [
            ("rabbbit", ("rabbbit", "rabbit")),
            ("babgbag", ("babgbag", "bag")),
            ("no match", ("abc", "d")),
            ("identical strings", ("abc", "abc")),
            ("t longer than s", ("ab", "abc")),
            ("repeated letter", ("aaaa", "aa")),
            ("single char target", ("aaa", "a")),
        ],
        ref_num_distinct, lambda a, r: (f"{a[0]}\n{a[1]}\n", str(r)),
    ),
))

# 40) longest-increasing-path-in-a-matrix : int[][] -> int
new.append(p_grid_int(
    "longest-increasing-path-in-a-matrix", "Longest Increasing Path in a Matrix", "hard", ["depth-first-search", "dynamic-programming", "memoization", "matrix", "graph", "topological-sort"],
    "Given an integer matrix, return the length of the longest strictly increasing path.\n\nFrom each cell you may move up, down, left or right, and only onto a strictly larger value. You may not move diagonally or step outside the matrix.\n\nInput: a single line holding the matrix as a list of rows, e.g. [[9,9,4],[6,6,8],[2,1,1]].\nOutput: the number of cells on the longest increasing path.",
    [
        {"input": "matrix = [[9,9,4],[6,6,8],[2,1,1]]", "output": "4", "explanation": "The longest increasing path is 1 -> 2 -> 6 -> 9."},
        {"input": "matrix = [[3,4,5],[3,2,6],[2,2,1]]", "output": "4", "explanation": "The longest increasing path is 3 -> 4 -> 5 -> 6."},
        {"input": "matrix = [[1]]", "output": "1", "explanation": "A single cell is a path of length 1."},
    ],
    ["1 <= matrix.length, matrix[i].length <= 200", "0 <= matrix[i][j] <= 2^31 - 1"],
    "longestIncreasingPath", "longest_increasing_path", "matrix",
    cases_from(
        [
            ("classic", ([[9, 9, 4], [6, 6, 8], [2, 1, 1]],)),
            ("winding path", ([[3, 4, 5], [3, 2, 6], [2, 2, 1]],)),
            ("single cell", ([[1]],)),
            ("all equal", ([[2, 2], [2, 2]],)),
            ("single increasing row", ([[1, 2, 3, 4]],)),
            ("single decreasing column", ([[4], [3], [2], [1]],)),
            ("mixed", ([[7, 8, 9], [9, 7, 6], [7, 2, 3]],)),
        ],
        ref_longest_increasing_path, lambda a, r: (jg(a[0]) + "\n", str(r)),
    ),
))

# 41) network-delay-time : (int[][], int, int) -> int
new.append(p_gridintint_int(
    "network-delay-time", "Network Delay Time", "medium", ["graph", "shortest-path", "heap", "breadth-first-search"],
    "You are given a network of n nodes labelled from 1 to n, and a list of travel times as directed edges times[i] = [ui, vi, wi], where ui is the source node, vi is the target node and wi is the time a signal takes to travel from source to target.\n\nA signal is sent from node k. Return the time it takes for all n nodes to receive the signal, which is the longest of the shortest arrival times. If it is impossible for every node to receive the signal, return -1.\n\nInput: line 1 is the list of edges, e.g. [[2,1,1],[2,3,1],[3,4,1]]. An empty list is written as []. Line 2 is the integer n, line 3 is the integer k.\nOutput: the time for every node to receive the signal, or -1.",
    [
        {"input": "times = [[2,1,1],[2,3,1],[3,4,1]], n = 4, k = 2", "output": "2", "explanation": "Nodes 1 and 3 receive the signal after 1, and node 4 receives it after 2, so the last arrival is at time 2."},
        {"input": "times = [[1,2,1]], n = 2, k = 1", "output": "1", "explanation": "The signal travels the single edge from node 1 to node 2 in time 1."},
        {"input": "times = [[1,2,1]], n = 2, k = 2", "output": "-1", "explanation": "The edge only points from 1 to 2, so a signal starting at node 2 never reaches node 1."},
    ],
    ["1 <= k <= n <= 100", "0 <= times.length <= 6000", "times[i].length == 3", "1 <= ui, vi <= n", "ui != vi", "0 <= wi <= 100", "all pairs (ui, vi) are distinct"],
    "networkDelayTime", "network_delay_time", "times", "n", "k",
    cases_from(
        [
            ("branching network", ([[2, 1, 1], [2, 3, 1], [3, 4, 1]], 4, 2)),
            ("single edge", ([[1, 2, 1]], 2, 1)),
            ("unreachable source", ([[1, 2, 1]], 2, 2)),
            ("lone node", ([], 1, 1)),
            ("detour is shorter", ([[1, 2, 9], [1, 3, 2], [3, 2, 3]], 3, 1)),
            ("zero weight edges", ([[1, 2, 0], [2, 3, 0]], 3, 1)),
            ("isolated node", ([[1, 2, 5]], 3, 1)),
        ],
        ref_network_delay_time, lambda a, r: (jg(a[0]) + "\n" + f"{a[1]}\n{a[2]}\n", str(r)),
    ),
))

# 42) is-graph-bipartite : int[][] -> bool
new.append(p_grid_bool(
    "is-graph-bipartite", "Is Graph Bipartite?", "medium", ["graph", "depth-first-search", "breadth-first-search", "union-find"],
    "There is an undirected graph with n nodes labelled from 0 to n - 1. You are given the graph as an adjacency list, where graph[u] is the list of nodes adjacent to node u.\n\nThe graph is bipartite if its nodes can be split into two sets A and B such that every edge joins one node in A to one node in B. Return true if the graph is bipartite, and false otherwise. The graph may be disconnected.\n\nInput: a single line holding the adjacency list, e.g. [[1,3],[0,2],[1,3],[0,2]]. A node with no neighbours is written as [].\nOutput: 'true' or 'false'.",
    [
        {"input": "graph = [[1,2,3],[0,2],[0,1,3],[0,2]]", "output": "false", "explanation": "Nodes 0, 1 and 2 form a triangle, an odd cycle, so no two-way split can separate every edge."},
        {"input": "graph = [[1,3],[0,2],[1,3],[0,2]]", "output": "true", "explanation": "Split the nodes into {0, 2} and {1, 3}; every edge joins the two sets."},
        {"input": "graph = [[]]", "output": "true", "explanation": "A single node with no edges is trivially bipartite."},
    ],
    ["graph.length == n", "1 <= n <= 100", "0 <= graph[u].length < n", "0 <= graph[u][i] <= n - 1", "graph[u] does not contain u", "all values of graph[u] are distinct", "if graph[u] contains v, then graph[v] contains u"],
    "isBipartite", "is_bipartite", "graph",
    cases_from(
        [
            ("odd cycle present", ([[1, 2, 3], [0, 2], [0, 1, 3], [0, 2]],)),
            ("even cycle", ([[1, 3], [0, 2], [1, 3], [0, 2]],)),
            ("single node no edges", ([[]],)),
            ("two separate edges", ([[1], [0], [3], [2]],)),
            ("triangle", ([[1, 2], [0, 2], [0, 1]],)),
            ("triangle in second component", ([[1], [0], [3, 4], [2, 4], [2, 3]],)),
            ("star graph", ([[1, 2, 3], [0], [0], [0]],)),
        ],
        ref_is_bipartite, lambda a, r: (jg(a[0]) + "\n", "true" if r else "false"),
    ),
))

# 43) letter-combinations : str -> str[]
new.append(p_str_strarr(
    "letter-combinations", "Letter Combinations of a Phone Number", "medium",
    ["string", "backtracking", "recursion", "combinatorics"],
    "Given a string containing digits from 2-9 inclusive, return every letter combination the number could spell on a telephone keypad.\n\nThe mapping is the one printed on the keys: 2 -> abc, 3 -> def, 4 -> ghi, 5 -> jkl, 6 -> mno, 7 -> pqrs, 8 -> tuv, 9 -> wxyz. The digit 1 carries no letters and never appears in the input.\n\nEach combination must spell its letters in the SAME ORDER as the digits that produced them: the first letter comes from the first digit, the second from the second, and so on. The combinations themselves may be returned in ANY ORDER - this problem is judged as a set, so your answer is accepted however you order the list.\n\nInput: a single line holding the digit string. An empty input is an empty line.\nOutput: a compact JSON array of strings, e.g. [\"ad\",\"ae\",\"af\"]. Return [] when the input is empty.",
    [
        {"input": "digits = \"23\"", "output": "[\"ad\",\"ae\",\"af\",\"bd\",\"be\",\"bf\",\"cd\",\"ce\",\"cf\"]", "explanation": "2 contributes one of a, b, c and 3 contributes one of d, e, f, so there are 3 x 3 = 9 combinations. Any ordering of the nine is accepted."},
        {"input": "digits = \"\"", "output": "[]", "explanation": "With no digits there is nothing to spell, so the answer is the empty list - not a list holding the empty string."},
        {"input": "digits = \"2\"", "output": "[\"a\",\"b\",\"c\"]", "explanation": "A single digit yields one combination per letter on that key."},
    ],
    ["0 <= digits.length <= 4", "digits[i] is a digit in the range ['2', '9']"],
    "letterCombinations", "letter_combinations", "digits",
    cases_from(
        [
            ("classic two digits", ("23",)),
            ("empty input", ("",)),
            ("single digit", ("2",)),
            ("four letter digit", ("7",)),
            ("two four letter digits", ("79",)),
            ("three digits", ("234",)),
            ("repeated digit", ("22",)),
        ],
        ref_letter_combinations,
        lambda a, r: (f"{a[0]}\n", json.dumps(r, separators=(",", ":"))),
    ),
    judge="unordered",
))

# ---------------------------------------------------------------- write
with io.open(PATH, encoding="utf-8") as f:
    data = json.load(f)
with io.open(RUNTIME_PATH, encoding="utf-8") as f:
    runtime = json.load(f)
existing = {p["id"] for p in data}
added = []
for p in new:
    if p["id"] in existing:
        print(f"skip (exists): {p['id']}")
        continue
    # Split the built dict into its two halves; pop so nothing is written twice.
    runtime[p["id"]] = {k: p.pop(k) for k in RUNTIME_KEYS if k in p}
    data.append(p)
    added.append(p["id"])

for path, payload in ((PATH, data), (RUNTIME_PATH, runtime)):
    with io.open(path, "w", encoding="utf-8") as f:
        # ensure_ascii=False: this rewrites the WHOLE file, including the problems it
        # skipped, so the default would re-encode any non-ASCII character already in the
        # catalog as a \uXXXX escape - a spurious diff on untouched entries.
        json.dump(payload, f, indent=2, ensure_ascii=False)
        f.write("\n")

print("added:", added)
print("total problems:", len(data))
