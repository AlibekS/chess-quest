#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const CATALOG_PATH = path.resolve(process.cwd(), 'public/data/lessons-catalog.json');

async function checkVideo(videoId) {
  const url = `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&format=json`;
  const res = await fetch(url);
  if (!res.ok) return { ok: false, status: res.status };
  const data = await res.json();
  return {
    ok: true,
    title: data.title,
    author: data.author_name,
    thumbnail: data.thumbnail_url,
  };
}

async function main() {
  if (!fs.existsSync(CATALOG_PATH)) {
    console.error('Missing lessons-catalog.json at', CATALOG_PATH);
    process.exit(1);
  }
  const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
  const steps = catalog.steps || [];
  const lessons = catalog.lessons || [];
  console.log(`Steps: ${steps.length}, Lessons: ${lessons.length}`);

  if (steps.length < 12) {
    console.error(`Expected 12 steps, got ${steps.length}`);
    process.exit(1);
  }
  if (lessons.length < 100) {
    console.error(`Expected >= 100 lessons, got ${lessons.length}`);
    process.exit(1);
  }

  let okCount = 0;
  let failCount = 0;
  const seenIds = new Set();

  // Check in batches of 10
  for (let i = 0; i < lessons.length; i += 10) {
    const batch = lessons.slice(i, i + 10);
    await Promise.all(
      batch.map(async (lesson) => {
        if (!lesson.video || lesson.video.source !== 'youtube' || !lesson.video.id) {
          failCount++;
          console.error(`Lesson ${lesson.id} missing video.id`);
          return;
        }
        seenIds.add(lesson.video.id);
        try {
          const check = await checkVideo(lesson.video.id);
          if (check.ok) {
            okCount++;
            if (check.author && !lesson.video.channel) {
              lesson.video.channel = check.author;
            }
          } else {
            failCount++;
            console.error(`oEmbed failed (${check.status}) for ${lesson.id} (${lesson.video.id})`);
          }
        } catch (err) {
          failCount++;
          console.error(`oEmbed error for ${lesson.id}:`, err.message);
        }
      })
    );
  }

  console.log(`Verified YouTube oEmbed: ${okCount}/${lessons.length} OK (${failCount} failed, ${seenIds.size} unique videos)`);
  if (failCount > 0) {
    process.exit(1);
  }
}

main();
