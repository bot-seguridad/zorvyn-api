'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

test('YouTube.js: reutiliza sesión, cachea 3 minutos, admite Video y LockupView y quita duplicados', async () => {
  const { youtubeiYts, setInnertubeFactoryForTests, resetInnertubeForTests } =
    await import('../providers/youtubei-yts.mjs');
  let creates = 0;
  let searches = 0;
  let options;
  const video = {
    type: 'Video',
    video_id: 'fKRtnMYMW08',
    title: { text: 'Video de prueba' },
    author: { name: 'Canal Video', url: 'https://youtube.com/@canalvideo' },
    description: 'Descripción de prueba',
    duration: { seconds: 239, text: '3:59' },
    view_count: { text: '238.930.087 visualizaciones' },
    published: { text: 'hace 3 años' },
    best_thumbnail: { url: 'https://i.ytimg.com/vi/fKRtnMYMW08/hq720.jpg' }
  };
  const lockup = {
    type: 'LockupView',
    content_id: 'lockup12345',
    content_type: 'VIDEO',
    metadata: {
      title: { text: 'Video Lockup' },
      metadata: { metadata_rows: [
        { metadata_parts: [{ text: { text: 'Canal Lockup' } }] },
        { metadata_parts: [
          { text: { text: '12.345 visualizaciones' } },
          { text: { text: 'hace 2 meses' } }
        ] }
      ] }
    },
    content_image: { image: [{ url: 'https://i.ytimg.com/vi/lockup12345/hqdefault.jpg' }] },
    duration: { seconds: 180, text: '3:00' }
  };

  setInnertubeFactoryForTests(async suppliedOptions => {
    creates++;
    options = suppliedOptions;
    return {
      async search(query, filters) {
        searches++;
        assert.equal(query, 'Komang');
        assert.deepEqual(filters, { type: 'video' });
        return { videos: [video, lockup, video] };
      }
    };
  });

  try {
    const first = await youtubeiYts({ q: 'Komang' });
    const second = await youtubeiYts({ q: 'komang' });
    assert.equal(creates, 1);
    assert.equal(searches, 1);
    assert.equal(options.retrieve_player, false);
    assert.equal(options.lang, 'es');
    assert.equal(options.location, 'AR');
    assert.equal(typeof options.fetch, 'function');
    assert.equal(first.length, 2);
    assert.deepEqual(second, first);
    assert.equal(first[0].videoId, 'fKRtnMYMW08');
    assert.equal(first[0].views, 238930087);
    assert.equal(first[0].ago, 'hace 3 años');
    assert.equal(first[1].title, 'Video Lockup');
    assert.equal(first[1].author.name, 'Canal Lockup');
    assert.equal(first[1].views, 12345);
    assert.equal(first[1].ago, 'hace 2 meses');
    assert.equal(first[1].duration.seconds, 180);
  } finally {
    resetInnertubeForTests();
  }
});
