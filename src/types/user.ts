export interface UserMusicPreferences {
  genres: string[];
  favoriteArtists?: string[];
  concertGoer: boolean;
  playingInstrument: boolean;
}

export interface UserProfile {
  uid?: string;
  id?: string;
  name?: string;
  age?: number;
  location?: string;
  bio?: string;
  interests?: string[];
  values?: string[];
  personalityTraits?: string[];
  goal?: string;
  photoUrl?: string;
  photoURL?: string;
  musicPreferences?: UserMusicPreferences;
}
