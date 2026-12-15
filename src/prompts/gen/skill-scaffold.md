id: {{id}}
version: 1.0.0
name: {{lang}} Development
description: General-purpose development skill for {{lang}} projects. Customize verifiers, anti_patterns, and examples for your specific project.
targets:
  - claude
  - cursor
  - openai
when_to_use:
  - When implementing new features in {{lang}}
  - When reviewing or refactoring {{lang}} code
  - When debugging issues in a {{lang}} project
inputs_required:
  - Task description or feature specification
  - Relevant file paths to modify or create
instructions: |
  Follow these practices for {{lang}} development:

  1. Understand the task fully before writing any code.
  2. Write clean, idiomatic {{lang}} — follow the conventions already present in the codebase.
  3. Verify your changes compile/parse before marking done.
  4. Run the test suite. If tests fail, fix them — do not delete or skip.
  5. Only modify files declared in output[]. Nothing else.
verifiers:
{{verifiers}}
anti_patterns:
{{antiPatterns}}
examples:
  - title: Basic feature implementation
    input: "Add a {{lang}} function that validates email format"
    output: "Implement the function, write a test, run the test suite ({{testCmd}}), confirm green."
language_targets:
  {{langKey}}:
    verifiers:
{{langVerifiers}}
    anti_patterns:
{{langAntiPatterns}}
  default:
    verifiers:
      - run your test suite
    anti_patterns:
      - skip tests to save time
      - ignore error handling
