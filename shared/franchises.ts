/** Original colour marks for each franchise. No official logos are used. */
export interface Franchise { id: string; name: string; city: string; a: string; b: string; ink: string; ground: string }
const f = (id: string, name: string, city: string, a: string, b: string, ink: string, ground: string): Franchise => ({ id, name, city, a, b, ink, ground });
export const FRANCHISES: Franchise[] = [
  f('CSK', 'Chennai Super Kings', 'Chennai', '#F2C230', '#1D4E9E', '#0B1526', 'M. A. Chidambaram Stadium, Chennai'),
  f('DC', 'Delhi Capitals', 'Delhi', '#2B62D9', '#D8353D', '#FFFFFF', 'Arun Jaitley Stadium, Delhi'),
  f('GT', 'Gujarat Titans', 'Ahmedabad', '#24344F', '#C9A45C', '#F3E3BF', 'Narendra Modi Stadium, Ahmedabad'),
  f('KKR', 'Kolkata Knight Riders', 'Kolkata', '#4B2A7B', '#D9B65A', '#F6E7BC', 'Eden Gardens, Kolkata'),
  f('LSG', 'Lucknow Super Giants', 'Lucknow', '#1F7FD1', '#F08A3C', '#FFFFFF', 'Ekana Cricket Stadium, Lucknow'),
  f('MI', 'Mumbai Indians', 'Mumbai', '#0E5FB4', '#CDA85A', '#FFFFFF', 'Wankhede Stadium, Mumbai'),
  f('PBKS', 'Punjab Kings', 'Mullanpur', '#C8283A', '#C9CDD6', '#FFFFFF', 'PCA New Stadium, Mullanpur'),
  f('RR', 'Rajasthan Royals', 'Jaipur', '#D63E8C', '#243F8F', '#FFFFFF', 'Sawai Mansingh Stadium, Jaipur'),
  f('RCB', 'Royal Challengers Bengaluru', 'Bengaluru', '#B3202C', '#D2AE5E', '#FFFFFF', 'M. Chinnaswamy Stadium, Bengaluru'),
  f('SRH', 'Sunrisers Hyderabad', 'Hyderabad', '#EE6B26', '#1C1C22', '#FFFFFF', 'Rajiv Gandhi Stadium, Hyderabad'),
];
export const FR = Object.fromEntries(FRANCHISES.map((x) => [x.id, x])) as Record<string, Franchise>;
