# The whole story

One dictionary keeps breaking. You fix it thirteen times.

Redis has hundreds of commands, and learning them by heart teaches you nothing. Start with one program that holds one dictionary, and keep asking the same question: what goes wrong next?

Each time something goes wrong, you add one part. After thirteen fixes you are looking at the inside of a real server, and you can explain every box in it, because you were there when it was needed.

[Figure: Thirteen problems, thirteen fixes](https://jeyavardhan-l.github.io/creating-redis/story.html#story) Press Next slowly. Before each click, look at the picture and guess what will go wrong.

## Why this order

The first nine chapters are about answering. You give the dictionary a voice, new kinds of values, and ways for many clients to work at once without stepping on each other.

The last four are about not losing anything: a diary, a photograph, a second machine and a lock on the door. They all hang on one idea from chapter 2. Every change goes through a single place. Once that is true, "write it down" and "tell the other server" are a few lines each.

## The two halves of the picture

Look at the finished picture once more. Everything on the left can be thrown away: connections, buffers, waiting clients. If the program restarts, the clients simply connect again.

The store in the middle cannot be thrown away. The parts on the right exist only to protect it. When you design a system of your own, that is a good first question: which part holds something that nobody can recreate?
