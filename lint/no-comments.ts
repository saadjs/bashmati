type Comment = { type: "Line" | "Block" | "Shebang" };

type Context = {
  sourceCode: { getAllComments(): Comment[] };
  report(problem: { node: Comment; message: string }): void;
};

export default {
  meta: { name: "bashmati" },
  rules: {
    "no-comments": {
      create(context: Context) {
        return {
          Program() {
            for (const comment of context.sourceCode.getAllComments()) {
              if (comment.type === "Shebang") continue;
              context.report({
                node: comment,
                message: "Comments are not allowed.",
              });
            }
          },
        };
      },
    },
  },
};
