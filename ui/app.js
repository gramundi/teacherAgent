const form = document.querySelector("#lesson-form");
const status = document.querySelector("#status");
const topic = document.querySelector("#topic");
const button = form.querySelector("button");
const lesson = document.querySelector("#lesson");
const lessonContent = document.querySelector("#lesson-content");
const saveButton = document.querySelector("#save-lesson");
const discardButton = document.querySelector("#discard-lesson");
const saveStatus = document.querySelector("#save-status");
let draft;

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (button.disabled) return;
  const value = topic.value.trim();
  if (!value) {
    status.textContent = "Please enter a topic.";
    return;
  }

  button.disabled = true;
  lesson.hidden = true;
  lessonContent.value = "";
  saveStatus.textContent = "";
  draft = undefined;
  status.textContent = "Asking Copilot...";
  try {
    const response = await fetch("/api/lesson", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ topic: value }),
    });
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || "Could not get a lesson.");
    }
    if (typeof data.answer !== "string" || !data.answer.trim() ||
        typeof data.draftId !== "string") {
      throw new Error("Copilot returned an empty response.");
    }
    draft = { id: data.draftId, topic: value };
    lessonContent.value = data.answer;
    lessonContent.disabled = false;
    saveButton.disabled = false;
    lesson.hidden = false;
    status.textContent = "Review and edit the lesson before approving it.";
  } catch (error) {
    status.textContent = `Unable to get a lesson: ${error.message}`;
  } finally {
    button.disabled = false;
  }
});

saveButton.addEventListener("click", async () => {
  if (saveButton.disabled) return;
  if (!draft || !lessonContent.value.trim()) {
    saveStatus.textContent = "Enter a lesson before approving it.";
    return;
  }
  saveButton.disabled = true;
  discardButton.disabled = true;
  button.disabled = true;
  lessonContent.disabled = true;
  status.textContent = "";
  saveStatus.textContent = "Saving approved lesson...";
  try {
    const response = await fetch("/api/lessons", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...draft, content: lessonContent.value, approved: true }),
    });
    const data = await response.json();
    if (!response.ok) {
      if (response.status === 409) draft = undefined;
      throw new Error(data.error || "Could not save the lesson.");
    }
    draft = undefined;
    saveStatus.textContent = "Approved lesson saved.";
  } catch (error) {
    saveStatus.textContent = `Unable to save the lesson: ${error.message}`;
  } finally {
    saveButton.disabled = !draft;
    lessonContent.disabled = !draft;
    discardButton.disabled = false;
    button.disabled = false;
  }
});

discardButton.addEventListener("click", () => {
  draft = undefined;
  lessonContent.value = "";
  saveStatus.textContent = "";
  lesson.hidden = true;
  status.textContent = "Draft discarded.";
});
