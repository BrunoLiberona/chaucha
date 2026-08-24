import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";
import jsdoc from "eslint-plugin-jsdoc";
import security from "eslint-plugin-security";
import prettier from "eslint-config-prettier";
import { defineConfig, globalIgnores } from "eslint/config";

/**
 * Formatting (indentation, quotes, semicolons, line width) is Prettier's job;
 * only correctness, security and convention rules live here.
 * `eslint-config-prettier` goes last and turns off anything that would clash.
 */
export default defineConfig([
    globalIgnores(["dist", "node_modules", "supabase/**"]),

    {
        files: ["src/**/*.{ts,tsx}"],
        extends: [
            js.configs.recommended,
            // The `TypeChecked` variants use type information: that is what
            // catches unawaited promises and impossible conditions.
            tseslint.configs.strictTypeChecked,
            tseslint.configs.stylisticTypeChecked,
            reactHooks.configs.flat.recommended,
            reactRefresh.configs.vite,
            jsdoc.configs["flat/recommended-typescript"],
            security.configs.recommended,
            prettier,
        ],
        languageOptions: {
            globals: globals.browser,
            parserOptions: {
                projectService: true,
                tsconfigRootDir: import.meta.dirname,
            },
        },
        rules: {
            // Project conventions
            "@typescript-eslint/explicit-function-return-type": [
                "error",
                {
                    // Inline callbacks are exempt: annotating them gets in the
                    // way more than it documents.
                    allowExpressions: true,
                    allowTypedFunctionExpressions: true,
                    allowHigherOrderFunctions: true,
                },
            ],

            // Pure functions at file scope go in as declarations. This is
            // expressed with a selector because `func-style` cannot tell scopes
            // apart, and inside a component an arrow is perfectly correct.
            "no-restricted-syntax": [
                "error",
                {
                    selector:
                        "Program > VariableDeclaration > VariableDeclarator > ArrowFunctionExpression",
                    message:
                        "Use `function name() {}` for file-scope functions, not an arrow assigned to a const.",
                },
                {
                    selector:
                        "Program > ExportNamedDeclaration > VariableDeclaration > VariableDeclarator > ArrowFunctionExpression",
                    message:
                        "Use `export function name() {}` instead of exporting an arrow assigned to a const.",
                },
            ],

            // Prettier already wraps at 100; this catches what it cannot break
            // on its own, such as a long comment.
            "max-len": [
                "warn",
                {
                    code: 100,
                    ignoreUrls: true,
                    ignoreStrings: true,
                    ignoreTemplateLiterals: true,
                    ignoreRegExpLiterals: true,
                },
            ],

            // Technical debt made visible on every `npm run lint`. The location
            // is "anywhere" because code comments are written in English, where
            // none of these terms is an ordinary word. It had to be "start" while
            // comments were in Spanish, since "todo" means "all" there.
            "no-warning-comments": [
                "warn",
                {
                    terms: ["todo", "fixme", "hack", "hotfix", "xxx", "debug", "wip"],
                    location: "anywhere",
                },
            ],

            // Documentation
            "jsdoc/require-jsdoc": [
                "warn",
                {
                    require: { FunctionDeclaration: true, ArrowFunctionExpression: false },
                    // React components are declared functions, so they fall
                    // under the same rule.
                    publicOnly: false,
                },
            ],
            "jsdoc/require-description": "warn",
            // Types are already in the signature; repeating them in the JSDoc
            // is noise that also drifts out of sync.
            "jsdoc/require-param": "off",
            "jsdoc/require-returns": "off",

            // Security
            // Flags any `obj[variable]` as suspicious, which in TypeScript with
            // `strict` is already covered by the type. It is the plugin's
            // noisiest rule by far.
            "security/detect-object-injection": "off",
            "no-eval": "error",
            "no-implied-eval": "error",
            "no-new-func": "error",
            "no-script-url": "error",

            // Correctness
            // An unawaited promise leaves unhandled errors and silent race
            // conditions behind; `void expr` documents that it is deliberate.
            "@typescript-eslint/no-floating-promises": "error",
            "@typescript-eslint/no-misused-promises": [
                "error",
                { checksVoidReturn: { attributes: false } },
            ],
            "@typescript-eslint/consistent-type-imports": [
                "error",
                { fixStyle: "inline-type-imports" },
            ],
            eqeqeq: ["error", "always", { null: "ignore" }],
            "no-console": ["warn", { allow: ["warn", "error"] }],
        },
    },

    // Configuration files: outside the TypeScript project, so it makes no sense
    // to analyse them with rules that need type information.
    {
        files: ["*.{js,ts}"],
        extends: [js.configs.recommended, prettier],
        languageOptions: { globals: globals.node },
    },
]);
