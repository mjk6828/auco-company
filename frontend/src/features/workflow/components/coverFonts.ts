import { Gaegu, Gowun_Batang, Hi_Melody, Nanum_Pen_Script } from "next/font/google";

// the letters of the handwritten covers, all under the OFL: fetched only when a post has such a cover
const hand = Gaegu({ weight: "700", subsets: ["latin"], preload: false });
const pen = Nanum_Pen_Script({ weight: "400", subsets: ["latin"], preload: false });
const note = Hi_Melody({ weight: "400", subsets: ["latin"], preload: false });
const book = Gowun_Batang({ weight: "400", subsets: ["latin"], preload: false });

export const COVER_FONTS = {
  hand: { weight: 700, family: hand.style.fontFamily },
  pen: { weight: 400, family: pen.style.fontFamily },
  note: { weight: 400, family: note.style.fontFamily },
  book: { weight: 400, family: book.style.fontFamily },
};
