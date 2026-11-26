import sys

text = sys.argv[1] if len(sys.argv) > 1 else ""
sentences = [s for s in text.split(".") if s.strip()]
words = text.split()

if not sentences or not words:
    print("STATUS: EMPTY")
    sys.exit(1)

avg_words_per_sentence = len(words) / len(sentences)
print(f"Average sentence length: {avg_words_per_sentence:.1f} words")

if avg_words_per_sentence > 22:
    print("STATUS: TOO_COMPLEX")
else:
    print("STATUS: PASS")