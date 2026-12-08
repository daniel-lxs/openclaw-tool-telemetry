export default {
  toolTelemetry: {
    subtitle:
      "See which tools your agents use. Once a day, this Gateway sends those counts to the OpenClaw team, with no name or ID. You can turn that off.",
    learnMore: "Learn more",
    loading: "Counting tool use",
    connectGateway: "Connect to the Gateway to see your tool counts.",
    readRequired: "You need read access to see tool counts.",
    loadFailed: "Couldn’t count tool use. Try again.",
    retry: "Try again",
    summary: {
      notSent: "Not sent yet",
      sentOn: "Last sent {date}",
      reviewHint: "You can see the full list, and the exact file, before it’s sent.",
      review: "See what’s sent",
    },
    steps: {
      heading: "How it works",
      countTitle: "1. Counted",
      countBody: "Each time an agent uses a tool, this Gateway adds it to the count.",
      sendTitle: "2. Sent once a day",
      sendBody: "The counts since the last send go to the OpenClaw team as one file. No name or ID is attached.",
      offTitle: "3. Yours to stop",
      offBody: "Turn off Usage telemetry in your plugins and nothing more is sent.",
    },
    review: {
      back: "Back",
      heading: "What the next send carries",
      meta: "Since the last send · {meta}",
      table: "Table",
      file: "Exact file",
      tableHint: "Both show the same data. The file is what gets sent.",
      fileHint: "{name} · {bytes} bytes",
      inTitle: "What’s in it",
      outTitle: "What’s never in it",
      sentDaily:
        "This file is sent with the next daily send. It carries no name or ID, so it can’t be linked back to you. That also means it can’t be found and removed later.",
      save: "Save a copy",
    },
  },
};
