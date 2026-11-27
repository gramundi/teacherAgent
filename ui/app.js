const form = document.querySelector("#lesson-form");
const status = document.querySelector("#status");
const topic = document.querySelector("#topic");
const button = form.querySelector("button");
const lesson = document.querySelector("#lesson");
const lessonContent = document.querySelector("#lesson-content");

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const value = topic.value.trim();
  if (!value) {
    status.textContent = "Please enter a topic.";
    return;
  }

  button.disabled = true;
  lesson.hidden = true;
  lessonContent.textContent = "";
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
    if (typeof data.answer !== "string" || !data.answer.trim()) {
      throw new Error("Copilot returned an empty response.");
    }
    lessonContent.textContent = data.answer;
    lesson.hidden = false;
    status.textContent = "Response received.";
  } catch (error) {
    status.textContent = `Unable to get a lesson: ${error.message}`;
  } finally {
    button.disabled = false;
  }
});
