// Artists the server adds to the public roster, once each (see
// api/_routes/sync-code-events.ts). After that they are edited, or deleted,
// in Admin → Artists. This repo and artists/* are public: no contact details
// or fees here.
import type { ArtistProfile } from '../../src/services/backendService';

export const CODE_ARTISTS: (ArtistProfile & { id: string })[] = [
  {
    id: 'rzi-riz',
    userId: '',
    stageName: 'Rzi Riz',
    category: 'music',
    subCategory: 'Punjabi singer',
    bio:
      'Rzi Riz is a British Punjabi singer from Manchester with a catalogue of released songs including Nachdi Tapdi, Kurti, Saheliya, Yaar Da Viyah, Intazar, Cluba Nu and Muqabley. ' +
      'The new single, Badami Rang, is out on 1 January 2027. Available for weddings, mehndi, sangeet, receptions, melas and live shows across the UK.',
    // From the "Yaar Da Viyah" teaser on the artist's own YouTube channel.
    profileImage: '/images/artists/rzi-riz.jpg',
    coverImage: '/images/artists/rzi-riz.jpg',
    genres: ['Punjabi', 'Bhangra'],
    hourlyRate: 0,
    location: 'Manchester, UK',
    experienceYears: 0,
    availableNow: true,
    featured: false,
    socialLinks: {
      website: 'https://rziriz.wordpress.com/rzi-riz-links/',
      instagram: 'https://www.instagram.com/rzi_riz/',
      spotify: 'https://open.spotify.com/artist/67tVrfFSMDRVp1wGhV4hiI',
      youtube: 'https://www.youtube.com/@rziriz_artist',
    },
    rating: 0,
    totalReviews: 0,
    eventsHosted: 0,
    totalAudience: '',
    pastShows: [],
  },
  {
    id: 'mehak-ali',
    userId: '',
    stageName: 'Mehak Ali',
    category: 'music',
    subCategory: 'Sufi, folk and playback singer',
    bio:
      'Mehak Ali is a Pakistani Sufi, folk and playback singer from Nankana Sahib. She won Music Talent Hunt in 2012 and broke through on Nescafé Basement with a rock take on "Kameez Teri Kaali". ' +
      'Her film songs include "Kaala Dooriya" from Dekh Magar Pyaar Say and the wedding favourite "Lahore Terey Tay" from Jawani Phir Nahi Ani 2. She has been nominated for a Mirchi Music Award, and in 2022 was Spotify\'s EQUAL Pakistan ambassador.',
    // The artist's own portrait, from her Apple Music page.
    profileImage: '/images/artists/mehak-ali.jpg',
    coverImage: '/images/artists/mehak-ali.jpg',
    genres: ['Sufi', 'Folk', 'Playback'],
    hourlyRate: 0,
    location: 'Lahore, Pakistan',
    experienceYears: 14,
    availableNow: true,
    featured: true,
    // All three are linked from her official YouTube channel.
    socialLinks: {
      website: '',
      instagram: 'https://www.instagram.com/realmehakali/',
      spotify: 'https://open.spotify.com/artist/6XnTAfn0rCJ6hrABktaOIW',
      youtube: 'https://www.youtube.com/@MehakAliOfficial',
    },
    rating: 0,
    totalReviews: 0,
    eventsHosted: 0,
    totalAudience: '',
    pastShows: [],
  },
];
